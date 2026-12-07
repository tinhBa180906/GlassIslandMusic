import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSafeMath,
  evaluateUnitConversion,
  filterCommandActions,
  parseQuickReminderCommand,
  parseQuickTimerCommand,
  type CommandPaletteAction,
} from "./commandEngine.ts";

test("evaluateSafeMath respects precedence, parentheses, unary minus, and rejects bad syntax", () => {
  assert.equal(evaluateSafeMath("(1250 * 1.1) / 4"), 343.75);
  assert.equal(evaluateSafeMath("2 + 3 * 4"), 14);
  assert.equal(evaluateSafeMath("2 ^ 3 ^ 2"), 512);
  assert.equal(evaluateSafeMath("-5 + 12"), 7);
  assert.equal(evaluateSafeMath("17 % 5"), 2);

  // Division by zero and invalid expressions rejected safely
  assert.equal(evaluateSafeMath("10 / 0"), null);
  assert.equal(evaluateSafeMath("10 % 0"), null);
  assert.equal(evaluateSafeMath("(2 + 3"), null);
  assert.equal(evaluateSafeMath("alert(1)"), null);
  assert.equal(evaluateSafeMath("42"), null); // bare number is not a math expression
});

test("evaluateUnitConversion converts length, temperature, mass, and digital storage", () => {
  const kmMi = evaluateUnitConversion("10 km to mi");
  assert.ok(kmMi && Math.abs(kmMi.numericValue - 6.2137) < 0.001);

  const fToC = evaluateUnitConversion("72 f to c");
  assert.ok(fToC && Math.abs(fToC.numericValue - 22.22) < 0.01);
  assert.equal(fToC?.targetUnit, "°C");

  const kgLb = evaluateUnitConversion("2.5 kg to lb");
  assert.ok(kgLb && Math.abs(kgLb.numericValue - 5.5116) < 0.001);

  const mbGb = evaluateUnitConversion("512 mb to gb");
  assert.equal(mbGb?.numericValue, 0.5);
  assert.equal(mbGb?.formatted, "0.5 GB");

  assert.equal(evaluateUnitConversion("10 apples to oranges"), null);
});

test("parseQuickTimerCommand, parseQuickReminderCommand, and filterCommandActions work cleanly", () => {
  const t = parseQuickTimerCommand("timer 25m");
  assert.deepEqual(t, { minutes: 25, seconds: 0, label: "25m" });

  const r = parseQuickReminderCommand("remind 15m Drink water");
  assert.equal(r?.delayMs, 15 * 60 * 1000);
  assert.equal(r?.title, "Drink water");

  const actions: CommandPaletteAction[] = [
    { id: "TODO", label: "Open Todo List", keywords: ["tasks", "todo"], category: "PANEL" },
    { id: "THEME", label: "Toggle Light/Dark Theme", keywords: ["sun", "moon"], category: "TOGGLE" },
  ];
  assert.equal(filterCommandActions(actions, "sun").length, 1);
  assert.equal(filterCommandActions(actions, "sun")[0]?.id, "THEME");
});
