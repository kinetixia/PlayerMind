// What a button does is read from the code. A name is only the fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { factsFor, mapButtons, route, type ClientScript } from "../src/analyze/buttons.js";
import { danger, opener } from "../src/autopilot/view.js";
import { parseLuau } from "../src/luau/ast.js";

const scripts = (files: Record<string, string>): ClientScript[] => Object.entries(files).map(([file, text]) => ({ file, script: parseLuau(text)!, instancePath: "StarterGui.Client." + file.split(".")[0] }));
const MENU = `local gui = game.Players.LocalPlayer.PlayerGui
local Market = game:GetService("MarketplaceService")
local remotes = game.ReplicatedStorage:WaitForChild("Remotes")
local Bag = require(script.Parent:WaitForChild("BagWindow"))
local function toggle(frame) frame.Visible = not frame.Visible end
gui.Hud.Menu.Activated:Connect(function() gui.MainMenu.Enabled = true end)
gui:WaitForChild("MainMenu"):WaitForChild("Star").MouseButton1Click:Connect(function()
  gui.ShopWindow.Enabled = true
end)
gui.Hud.BuyMenu.Activated:Connect(function() gui.Offers.Visible = true end)
gui.Hud.Gem.Activated:Connect(function() Market:PromptProductPurchase(game.Players.LocalPlayer, 1) end)
gui.Hud.Heart.Activated:Connect(function() remotes.SellAll:FireServer() end)
gui.Hud.Cog.Activated:Connect(function() remotes.Shop:FireServer("BuyPet", 1) end)
gui.Hud.Sack.Activated:Connect(Bag.open)
gui.Hud.ShopNews.Activated:Connect(function() print("news") end)
gui.Hud.BuyOdd.Activated:Connect(function() gui.Offers.Visible = true somewhere.else_() end)
`;
const BAG = "local M = {}\nlocal frame = Instance.new(\"Frame\")\nframe.Name = \"BagFrame\"\nfunction M.open() frame.Visible = true end\nreturn M\n";

test("a button is known by what its code does, also through another module", () => {
  const map = mapButtons(scripts({ "Menu.client.luau": MENU, "BagWindow.luau": BAG }));
  assert.equal(map.loose, false);
  assert.deepEqual(factsFor(map, "Hud.Sack").map((f) => [f.opens, f.known]), [[["BagFrame"], true]]);
  assert.equal(danger(map, "Hud.BuyMenu"), null, "a harmless name is not needed when the code only shows a screen");
  assert.match(danger(map, "Hud.Gem")!, /Robux/, "a harmless name doesn't hide a purchase");
  assert.match(danger(map, "Hud.Heart")!, /to the server/);
  assert.match(danger(map, "Hud.Cog")!, /to the server/, "one remote for many actions is judged by the action it sends");
  assert.match(danger(map, "Hud.BuyOdd")!, /looks like/, "code that can't be followed keeps the careful answer");
  assert.match(danger(map, "Hud.SellEverything")!, /looks like/);
  assert.equal(danger(map, "Hud.Menu"), null);
});

test("a button whose effect nobody could read is never pressed, however harmless it sounds", () => {
  const map = mapButtons(scripts({ "Menu.client.luau": MENU + `
gui.Hud.Star.Activated:Connect(function() gui.MainMenu.Enabled = true Controllers.Star:Go() end)
gui.Hud.Bell.Activated:Connect(getHandler("bell"))
gui.Hud.Leaf.Activated:Connect(function() remotes.Sync:FireServer() gui.MainMenu.Enabled = true end)
gui.ShopWindow.Open.Activated:Connect(function() gui.Offers.Visible = true end)
gui.Hud:FindFirstChild("Deep", true).Activated:Connect(function() gui.Offers.Visible = true end)
`, "BagWindow.luau": BAG }));
  assert.match(danger(map, "Hud.Nowhere")!, /No readable code/);
  assert.match(danger(map, "Hud.Star")!, /could not be followed/);
  assert.match(danger(map, "Hud.Bell")!, /could not be followed/);
  assert.match(danger(map, "Hud.Leaf")!, /calls the server/, "also when the remote has a harmless name");
  assert.equal(danger(map, "ShopWindow.Open"), null);
  assert.match(danger(map, "NewsWindow.Open")!, /No readable code/, "a button elsewhere with the same name proves nothing");
  assert.equal(danger(map, "Hud.Row.Deep"), null);
  // No code at all, as in a place whose scripts can't be read.
  assert.match(danger({ buttons: [], loose: false }, "Hud.Play")!, /No readable code/);
});

test("a second handler on the same button counts, also when it names the button in a shorter way", () => {
  const map = mapButtons(scripts({ "Menu.client.luau": MENU, "BagWindow.luau": BAG, "Extra.client.luau": `return function(hud)
  hud:WaitForChild("Menu").Activated:Connect(function() game:GetService("MarketplaceService"):PromptGamePassPurchase(game.Players.LocalPlayer, 5) end)
end` }));
  assert.match(danger(map, "Hud.Menu")!, /Robux/);
});

test("functions that are handed on by name are followed", () => {
  const of = (body: string) => danger(mapButtons(scripts({ "A.client.luau": `local Market = game:GetService("MarketplaceService")
local gui = script.Parent
local Shop = require(script.Parent.Shop)
local function buy() Market:PromptProductPurchase(game.Players.LocalPlayer, 1) end
local function show() gui.Window.Visible = true end
gui.Hud.Go.Activated:Connect(function() ${body} end)`, "Shop.luau": "local M = {}\nfunction M:Play() game.ReplicatedStorage.Take:FireServer() end\nreturn M" })), "Hud.Go");
  for (const body of ["task.spawn(buy)", "task.delay(1, buy)", "pcall(buy)", "coroutine.wrap(buy)()", "gui.Fade.Completed:Connect(buy)", "pcall(Market.PromptProductPurchase, Market, player, 1)"]) assert.match(of(body)!, /Robux/, body);
  assert.match(of("Shop:Play()")!, /server/, "a method of the game's own module is not an engine method");
  assert.match(of("task.spawn(unknownThing)")!, /could not be followed/);
  for (const body of ["task.spawn(show)", "gui.Window.Visible = true gui.Click:Play()"]) assert.equal(of(body), null, body);
  // Filling a list with buy buttons is not buying.
  assert.equal(of("show() gui.Window.Item.Activated:Connect(function() buy() end)"), null);
});

test("a screen two presses away is reached, and never through a purchase", () => {
  const map = mapButtons(scripts({ "Menu.client.luau": MENU, "BagWindow.luau": BAG }));
  const visible = ["Hud.ShopNews", "Hud.Gem", "Hud.Menu", "Hud.Sack"], safe = (n: string) => !danger(map, n);
  assert.deepEqual(route(map, ["ShopWindow"], visible, safe), ["Hud.Menu", "Star"]);
  assert.deepEqual(route(map, ["BagFrame"], visible, safe), ["Hud.Sack"]);
  assert.deepEqual(route(map, ["Nothing"], visible, safe), []);
  // The name says shop, the code says that it opens nothing.
  assert.equal(opener(["ShopWindow"], [], [{ name: "Hud.ShopNews", text: "" }], map), undefined);
});

test("one handler for many buttons without names makes every risky name count again", () => {
  const map = mapButtons(scripts({ "Menu.client.luau": MENU + "for _, b in gui.Items:GetChildren() do b.Activated:Connect(function() remotes.Take:FireServer(b.Name) end) end\n", "BagWindow.luau": BAG }));
  assert.equal(map.loose, true);
  assert.match(danger(map, "Hud.BuyMenu")!, /looks like/);
  assert.match(danger(map, "Hud.ShopNews")!, /could not be assigned/);
  assert.equal(danger(map, "Hud.Menu"), null, "its own code shows a screen and was read to the end");
});

test("React and Fusion tables are read too", () => {
  const map = mapButtons(scripts({ "App.luau": `local React = require(game.ReplicatedStorage.React)
return function() return React.createElement("TextButton", { Name = "Daily", [React.Event.Activated] = function() game.ReplicatedStorage.Claim:FireServer() end }) end` }));
  assert.deepEqual(factsFor(map, "Hud.Daily").map((f) => f.remotes), [["Claim"]]);
});
