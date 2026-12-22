# Notices for the simulator

The simulator in `sim/` is part of playermind and rocore. It contains or was made from the work of others.

- **Luau**, the language and its virtual machine, compiled to WebAssembly without changes. Copyright (c) 2019-2025 Roblox Corporation. Copyright (c) 1994-2019 Lua.org, PUC-Rio. MIT license. Source: the crate `luau0-src` by Aleksandr Orlenko.
- **Emscripten** runtime with **musl** libc (MIT license, copyright (c) 2005-2020 Rich Felker, et al.) and LLVM's **libc++** and **libc++abi** (Apache License 2.0 with LLVM exceptions), linked into the same module.
- Names, types and defaults of the Roblox API in `api.json`, collected from three projects under the MIT license: **rbx-dom** (`rbx_reflection_database` by Lucien Greathouse, Micah Reid and Ken Loeffler), **@rbxts/types** (by roblox-ts) and the type definitions of **luau-lsp** (copyright (c) JohnnyMorganz).

The simulated Roblox itself is written for these plugins. It is not affiliated with Roblox Corporation and contains no code or assets of the Roblox engine.

## MIT license

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
