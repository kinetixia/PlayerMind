// The only door between the Luau VM and the outside. It has no files, no network and no
// process access: the module imports a clock and nothing else that a script could reach.
#include "lua.h"
#include "lualib.h"
#include "luacode.h"

#include <emscripten.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <unordered_map>

static lua_State* G = nullptr;
static size_t used = 0, memoryLimit = size_t(768) << 20;
static double steps = 0, budget = 1e18;
static bool sampling = false;
static std::unordered_map<std::string, double> samples;
static std::string result;

static const int EVERY = 31;

static void* allocate(void*, void* ptr, size_t osize, size_t nsize)
{
    if (nsize == 0)
    {
        used -= osize;
        free(ptr);
        return nullptr;
    }
    if (nsize > osize && used + (nsize - osize) > memoryLimit)
        return nullptr;
    void* out = realloc(ptr, nsize);
    if (out)
        used += nsize - osize;
    return out;
}

/** The first frame that belongs to the game and not to the simulated Roblox around it. */
static bool gameFrame(lua_State* L, lua_Debug* ar)
{
    for (int level = 0; lua_getinfo(L, level, "sln", ar); level++)
        if (strcmp(ar->what, "C") != 0 && strncmp(ar->short_src, "rt/", 3) != 0)
            return true;
    return false;
}

static void interrupt(lua_State* L, int gc)
{
    if (gc >= 0)
        return;
    steps++;
    budget--;
    if (sampling && fmod(steps, EVERY) == 0)
    {
        lua_Debug ar;
        if (gameFrame(L, &ar))
            samples[std::string(ar.short_src) + "\n" + std::to_string(ar.linedefined) + "\n" + (ar.name ? ar.name : "")] += EVERY;
    }
    if (budget < 0)
    {
        // Only the game's own code is stopped. The engine around it has to be able to clean up.
        lua_Debug ar;
        if (lua_getinfo(L, 0, "s", &ar) && strncmp(ar.short_src, "rt/", 3) != 0)
            luaL_error(L, "Script timeout: exhausted allowed execution time");
    }
}

static const char* kindOf(lua_State* L, int idx)
{
    int t = lua_type(L, idx);
    if (t == LUA_TVECTOR)
        return "Vector3";
    if (t == LUA_TTABLE && lua_getmetatable(L, idx))
    {
        lua_rawgetfield(L, -1, "__kind");
        const char* k = lua_type(L, -1) == LUA_TSTRING ? lua_tostring(L, -1) : nullptr;
        lua_pop(L, 2);
        if (k)
            return k;
    }
    return nullptr;
}

static int h_typeof(lua_State* L)
{
    luaL_checkany(L, 1);
    const char* k = kindOf(L, 1);
    lua_pushstring(L, k ? k : luaL_typename(L, 1));
    return 1;
}

static int h_type(lua_State* L)
{
    luaL_checkany(L, 1);
    const char* k = kindOf(L, 1);
    lua_pushstring(L, !k ? lua_typename(L, lua_type(L, 1)) : lua_type(L, 1) == LUA_TVECTOR ? "vector" : "userdata");
    return 1;
}

static int h_kind(lua_State* L)
{
    const char* k = lua_isnone(L, 1) ? nullptr : kindOf(L, 1);
    if (k)
        lua_pushstring(L, k);
    else
        lua_pushnil(L);
    return 1;
}

static int h_getmeta(lua_State* L)
{
    if (!lua_getmetatable(L, 1))
        lua_pushnil(L);
    return 1;
}

static int h_vectormeta(lua_State* L)
{
    luaL_checktype(L, 1, LUA_TTABLE);
    lua_pushvector(L, 0, 0, 0);
    lua_pushvalue(L, 1);
    lua_setmetatable(L, -2);
    return 0;
}

static int h_stringmeta(lua_State* L)
{
    luaL_checktype(L, 1, LUA_TTABLE);
    lua_pushstring(L, "");
    lua_pushvalue(L, 1);
    lua_setmetatable(L, -2);
    return 0;
}

static int h_fail(lua_State* L)
{
    lua_Debug ar;
    std::string text = luaL_checkstring(L, 1);
    if (gameFrame(L, &ar) && ar.currentline > 0)
        text = std::string(ar.short_src) + ":" + std::to_string(ar.currentline) + ": " + text;
    lua_pushlstring(L, text.data(), text.size());
    lua_error(L);
}

/** Where the game is right now, as "chunk", line. */
static int h_where(lua_State* L)
{
    lua_State* T = lua_isthread(L, 1) ? lua_tothread(L, 1) : L;
    lua_Debug ar;
    if (!gameFrame(T, &ar))
        return 0;
    lua_pushstring(L, ar.short_src);
    lua_pushinteger(L, ar.currentline);
    return 2;
}

static int h_compile(lua_State* L)
{
    size_t n = 0;
    const char* src = luaL_checklstring(L, 1, &n);
    const char* name = luaL_checkstring(L, 2);
    lua_CompileOptions o = {};
    o.optimizationLevel = 1;
    // Level 2 keeps the names of locals, so that a report can say which number changed.
    o.debugLevel = 2;
    o.coverageLevel = lua_toboolean(L, 4) ? 1 : 0;
    // Constant folding of vectors has to match the runtime's own Vector3.
    o.vectorLib = "Vector3";
    o.vectorCtor = "new";
    size_t size = 0;
    char* code = luau_compile(src, n, &o, &size);
    if (!code)
        luaL_error(L, "not enough memory");
    int status = luau_load(L, name, code, size, lua_istable(L, 3) ? 3 : 0);
    free(code);
    if (status == 0)
        return 1;
    lua_pushnil(L);
    lua_insert(L, -2);
    return 2;
}

/** What a function of the game holds on to: the names, the values and how many there are. */
static int h_upvalues(lua_State* L)
{
    luaL_checktype(L, 1, LUA_TFUNCTION);
    lua_newtable(L);
    lua_newtable(L);
    int n = 0;
    if (!lua_iscfunction(L, 1))
        while (const char* name = lua_getupvalue(L, 1, n + 1))
        {
            n++;
            lua_rawseti(L, -2, n);
            lua_pushstring(L, name);
            lua_rawseti(L, -3, n);
        }
    lua_pushinteger(L, n);
    return 3;
}

static int h_steps(lua_State* L)
{
    lua_pushnumber(L, steps);
    return 1;
}

static int h_budget(lua_State* L)
{
    double old = budget;
    budget = luaL_checknumber(L, 1);
    lua_pushnumber(L, old);
    return 1;
}

static int h_sample(lua_State* L)
{
    sampling = lua_toboolean(L, 1);
    if (sampling)
        samples.clear();
    return 0;
}

static int h_samples(lua_State* L)
{
    lua_createtable(L, 0, int(samples.size()));
    for (auto& s : samples)
    {
        lua_pushlstring(L, s.first.data(), s.first.size());
        lua_pushnumber(L, s.second);
        lua_rawset(L, -3);
    }
    return 1;
}

static int h_collect(lua_State* L)
{
    lua_gc(L, LUA_GCCOLLECT, 0);
    lua_pushnumber(L, double(lua_gc(L, LUA_GCCOUNT, 0)) + lua_gc(L, LUA_GCCOUNTB, 0) / 1024.0);
    return 1;
}

static int h_now(lua_State* L)
{
    lua_pushnumber(L, emscripten_get_now());
    return 1;
}

static void onCoverage(void* context, const char*, int, int, const int* hits, size_t size)
{
    lua_State* L = static_cast<lua_State*>(context);
    for (size_t i = 0; i < size; i++)
        if (hits[i] >= 0)
        {
            lua_rawgeti(L, -1, int(i));
            double old = lua_isnil(L, -1) ? 0 : lua_tonumber(L, -1);
            lua_pop(L, 1);
            lua_pushnumber(L, old + hits[i]);
            lua_rawseti(L, -2, int(i));
        }
}

/** Lines of a script that can run, with how often they did. */
static int h_coverage(lua_State* L)
{
    luaL_checktype(L, 1, LUA_TFUNCTION);
    lua_newtable(L);
    lua_getcoverage(L, 1, L, onCoverage);
    return 1;
}

// JSON, used for the world that comes in, the report that goes out and HttpService.
struct Reader
{
    lua_State* L;
    const char *p, *end;
    int depth = 0;

    [[noreturn]] void bad() { luaL_error(L, "Can't parse JSON"); }
    void space()
    {
        while (p < end && (*p == ' ' || *p == '\n' || *p == '\t' || *p == '\r'))
            p++;
    }
    unsigned hex()
    {
        unsigned v = 0;
        for (int i = 0; i < 4; i++)
        {
            if (p >= end)
                bad();
            char c = *p++;
            v = v * 16 + (c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : (bad(), 0));
        }
        return v;
    }
    static void utf8(luaL_Strbuf* b, unsigned c)
    {
        if (c < 0x80)
            luaL_addchar(b, char(c));
        else if (c < 0x800)
        {
            luaL_addchar(b, char(0xc0 | c >> 6));
            luaL_addchar(b, char(0x80 | (c & 63)));
        }
        else if (c < 0x10000)
        {
            luaL_addchar(b, char(0xe0 | c >> 12));
            luaL_addchar(b, char(0x80 | (c >> 6 & 63)));
            luaL_addchar(b, char(0x80 | (c & 63)));
        }
        else
        {
            luaL_addchar(b, char(0xf0 | c >> 18));
            luaL_addchar(b, char(0x80 | (c >> 12 & 63)));
            luaL_addchar(b, char(0x80 | (c >> 6 & 63)));
            luaL_addchar(b, char(0x80 | (c & 63)));
        }
    }
    void string()
    {
        const char* start = ++p;
        while (p < end && *p != '"' && *p != '\\')
            p++;
        if (p < end && *p == '"')
        {
            lua_pushlstring(L, start, p - start);
            p++;
            return;
        }
        luaL_Strbuf b;
        luaL_buffinit(L, &b);
        luaL_addlstring(&b, start, p - start);
        while (true)
        {
            if (p >= end)
                bad();
            char c = *p++;
            if (c == '"')
                break;
            if (c != '\\')
            {
                luaL_addchar(&b, c);
                continue;
            }
            if (p >= end)
                bad();
            c = *p++;
            if (c == 'u')
            {
                unsigned u = hex();
                if (u >= 0xd800 && u < 0xdc00 && end - p >= 6 && p[0] == '\\' && p[1] == 'u')
                {
                    p += 2;
                    u = 0x10000 + ((u - 0xd800) << 10) + (hex() - 0xdc00);
                }
                utf8(&b, u);
            }
            else
                luaL_addchar(&b, c == 'n' ? '\n' : c == 't' ? '\t' : c == 'r' ? '\r' : c == 'b' ? '\b' : c == 'f' ? '\f' : c);
        }
        luaL_pushresult(&b);
    }
    void value()
    {
        luaL_checkstack(L, 4, "json");
        if (++depth > 200)
            bad();
        space();
        if (p >= end)
            bad();
        if (*p == '{')
        {
            p++;
            lua_newtable(L);
            space();
            if (p < end && *p == '}')
                p++;
            else
                while (true)
                {
                    space();
                    if (p >= end || *p != '"')
                        bad();
                    string();
                    space();
                    if (p >= end || *p++ != ':')
                        bad();
                    value();
                    lua_rawset(L, -3);
                    space();
                    if (p >= end)
                        bad();
                    char c = *p++;
                    if (c == '}')
                        break;
                    if (c != ',')
                        bad();
                }
        }
        else if (*p == '[')
        {
            p++;
            lua_newtable(L);
            space();
            if (p < end && *p == ']')
                p++;
            else
                for (int i = 1;; i++)
                {
                    value();
                    lua_rawseti(L, -2, i);
                    space();
                    if (p >= end)
                        bad();
                    char c = *p++;
                    if (c == ']')
                        break;
                    if (c != ',')
                        bad();
                }
        }
        else if (*p == '"')
            string();
        else if (end - p >= 4 && !memcmp(p, "true", 4))
        {
            p += 4;
            lua_pushboolean(L, 1);
        }
        else if (end - p >= 5 && !memcmp(p, "false", 5))
        {
            p += 5;
            lua_pushboolean(L, 0);
        }
        else if (end - p >= 4 && !memcmp(p, "null", 4))
        {
            p += 4;
            lua_pushnil(L);
        }
        else
        {
            // The input always ends with a zero byte, so strtod can't run past it.
            char* stop = nullptr;
            if (*p != '-' && (*p < '0' || *p > '9'))
                bad();
            double d = strtod(p, &stop);
            if (stop == p)
                bad();
            p = stop;
            lua_pushnumber(L, d);
        }
        depth--;
    }
};

static int h_decode(lua_State* L)
{
    size_t n = 0;
    const char* s = luaL_checklstring(L, 1, &n);
    Reader r{L, s, s + n};
    r.value();
    r.space();
    if (r.p != r.end)
        r.bad();
    return 1;
}

static void quote(std::string& out, const char* s, size_t n)
{
    out += '"';
    for (size_t i = 0; i < n; i++)
    {
        unsigned char c = s[i];
        if (c == '"' || c == '\\')
        {
            out += '\\';
            out += char(c);
        }
        else if (c == '\n')
            out += "\\n";
        else if (c < 0x20)
        {
            char b[8];
            snprintf(b, sizeof b, "\\u%04x", c);
            out += b;
        }
        else
            out += char(c);
    }
    out += '"';
}

static void write(lua_State* L, std::string& out, int depth)
{
    luaL_checkstack(L, 4, "json");
    if (depth > 100)
        luaL_error(L, "tables cannot be cyclic");
    switch (lua_type(L, -1))
    {
    case LUA_TBOOLEAN:
        out += lua_toboolean(L, -1) ? "true" : "false";
        break;
    case LUA_TNUMBER:
    {
        double d = lua_tonumber(L, -1);
        char b[40];
        if (isfinite(d))
            snprintf(b, sizeof b, d == floor(d) && fabs(d) < 1e15 ? "%.0f" : "%.17g", d);
        else
            snprintf(b, sizeof b, "null");
        out += b;
        break;
    }
    case LUA_TSTRING:
    {
        size_t n;
        const char* s = lua_tolstring(L, -1, &n);
        quote(out, s, n);
        break;
    }
    case LUA_TTABLE:
    {
        int n = lua_objlen(L, -1);
        if (n > 0)
        {
            out += '[';
            for (int i = 1; i <= n; i++)
            {
                if (i > 1)
                    out += ',';
                lua_rawgeti(L, -1, i);
                write(L, out, depth + 1);
                lua_pop(L, 1);
            }
            out += ']';
            break;
        }
        bool first = true;
        lua_pushnil(L);
        while (lua_next(L, -2))
        {
            out += first ? '{' : ',';
            first = false;
            lua_pushvalue(L, -2);
            size_t k;
            const char* s = lua_tolstring(L, -1, &k);
            quote(out, s ? s : "?", s ? k : 1);
            lua_pop(L, 1);
            out += ':';
            write(L, out, depth + 1);
            lua_pop(L, 1);
        }
        out += first ? "[]" : "}";
        break;
    }
    default:
        out += "null";
    }
}

static int h_encode(lua_State* L)
{
    luaL_checkany(L, 1);
    lua_settop(L, 1);
    // A Lua error would skip the destructor, so keep the text in a global.
    static std::string out;
    out.clear();
    write(L, out, 0);
    lua_pushlstring(L, out.data(), out.size());
    return 1;
}

static const luaL_Reg natives[] = {{"typeof", h_typeof}, {"type", h_type}, {"kind", h_kind}, {"getmeta", h_getmeta}, {"vectormeta", h_vectormeta},
    {"stringmeta", h_stringmeta}, {"fail", h_fail}, {"where", h_where}, {"compile", h_compile}, {"upvalues", h_upvalues}, {"steps", h_steps}, {"budget", h_budget},
    {"sample", h_sample}, {"samples", h_samples}, {"collect", h_collect}, {"now", h_now}, {"coverage", h_coverage}, {"decode", h_decode},
    {"encode", h_encode}, {nullptr, nullptr}};

extern "C"
{
    EMSCRIPTEN_KEEPALIVE int vm_open(int megabytes)
    {
        memoryLimit = size_t(megabytes) << 20;
        G = lua_newstate(allocate, nullptr);
        if (!G)
            return 1;
        luaL_openlibs(G);
        luaL_register(G, "host", natives);
        lua_settop(G, 0);
        lua_callbacks(G)->interrupt = interrupt;
        return 0;
    }

    EMSCRIPTEN_KEEPALIVE void* vm_alloc(int size) { return malloc(size); }

    /** Compile and run one chunk with a string argument. The string it returns is the result. */
    EMSCRIPTEN_KEEPALIVE int vm_run(char* name, char* code, int codeSize, char* arg, int argSize)
    {
        result.clear();
        budget = 1e18;
        lua_State* L = lua_newthread(G);
        lua_CompileOptions o = {};
        o.optimizationLevel = 1;
        o.debugLevel = 1;
        size_t size = 0;
        char* bytes = luau_compile(code, codeSize, &o, &size);
        int status = luau_load(L, name, bytes, size, 0);
        free(bytes);
        free(name);
        free(code);
        if (status == 0)
        {
            lua_pushlstring(L, arg, argSize);
            free(arg);
            status = lua_pcall(L, 1, 1, 0);
        }
        else
            free(arg);
        size_t n = 0;
        if (const char* s = lua_tolstring(L, -1, &n))
            result.assign(s, n);
        lua_settop(G, 0);
        return status;
    }

    EMSCRIPTEN_KEEPALIVE const char* vm_result() { return result.data(); }
    EMSCRIPTEN_KEEPALIVE int vm_result_size() { return int(result.size()); }
}
