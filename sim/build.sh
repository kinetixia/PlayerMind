#!/bin/sh
# Rebuild luau.wasm from the official Luau sources, as packaged on crates.io.
#   conda create -n em -c conda-forge emscripten=4.0.9 && conda activate em
#   conda create -n bin -c conda-forge binaryen=121   (the version emscripten 4.0.9 really needs)
#   EM_BINARYEN_ROOT=/path/to/envs/bin sh sim/build.sh
set -eu
cd "$(dirname "$0")"
crate=luau0-src-0.24.1+luau748
sum=ab2f621c6f730cd6bce953ba86144e1c3acd1e7b4f0032bfac14d31ea2c9fb34
work=${WORK:-$(mktemp -d)}
[ -f "$work/luau.crate" ] || curl -fsSL "https://static.crates.io/crates/luau0-src/$crate.crate" -o "$work/luau.crate"
echo "$sum  $work/luau.crate" | sha256sum -c -
tar xzf "$work/luau.crate" -C "$work"
l=$work/$crate/luau
flags="-Oz -std=c++17 -fwasm-exceptions -fno-math-errno -DLUA_VECTOR_SIZE=3 -DLUAI_MAXCSTACK=100000 -I$l/Common/include -I$l/Ast/include -I$l/Bytecode/include -I$l/Bytecode/src -I$l/Compiler/include -I$l/VM/include -I$l/VM/src"
mkdir -p "$work/o"
for f in "$l"/Common/src/*.cpp "$l"/Ast/src/*.cpp "$l"/Bytecode/src/BytecodeBuilder.cpp "$l"/Compiler/src/*.cpp "$l"/VM/src/*.cpp native/glue.cpp; do
  opt=$flags
  case $f in */VM/src/*) opt="$flags -O2";; esac
  o=$work/o/$(echo "$f" | tr '/ ' '__').o
  echo "[ -f '$o' ] && [ '$o' -nt '$f' ] || em++ $opt -c '$f' -o '$o'"
done | xargs -d '\n' -P "$(nproc)" -I{} sh -c '{}'
em++ -Oz -fwasm-exceptions "$work"/o/*.o -o "$work/luau.mjs" -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=1gb -sSTACK_SIZE=2mb --no-entry
cp "$work/luau.wasm" native/luau.wasm
ls -l native/luau.wasm
