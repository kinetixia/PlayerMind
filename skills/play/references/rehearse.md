# Rehearsal without Studio

`playermind_rehearse` runs the game's own Luau code in a simulated Roblox. A simulated player joins, presses and touches what is there, buys, waits, dies, leaves, comes back, meets a data store failure and sends changed remote messages. It takes a few seconds and needs no Studio, no approval and no setup.

1. Call `playermind_rehearse`. Without arguments it finds the Rojo project or the saved `.rbxl` by itself. Pass `place` only when it says that there are several.
2. Start with what is marked `certain`. Nothing outside the project was involved there. `likely` means that the script also uses something the project doesn't contain. `check first` comes from such a stand-in and is often no bug.
3. Read the lines it names before you change them. For a wiped save, an exploit or a repeated purchase, tell the creator what happened in the run, in one sentence and with the numbers it gives.
4. Fix what belongs to the task and call the tool again. It says what is new and what is gone.
5. When parts of the map are missing from the project, suggest **File > Save to File** in Studio, into the project folder. The run then has the real map.

The run knows the code, not the look. Physics, animation, rendering and other players' connections are only roughly there, and lines that never ran are listed. A clean rehearsal is no proof that the game works in Roblox. For that, use an agent in Studio.

This already happens by itself around every edit. `"rehearsal": "off"` in `.playermind/config.json` turns it off.
