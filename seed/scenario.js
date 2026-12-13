// Synthetic household used for the demo. Every name and number here is made up.
export const SCENARIO = [
  { session: "session-1", date: "2026-10-05", title: "Session 1 · first check-in (EN)", turns: [
    "Hi, I'm Ana. Marco and I take home $4,600 a month from his salary, and my bookkeeping side business brings in about $900 a month. Rent is $1,650 a month due on the 1st. Car payment $385 a month. Groceries about $700 a month. Utilities and phone about $260 a month. We spend about $900 a month on gas, dining and everything else. We have a credit card with a $4,800 balance at 24.99% APR, minimum $120. Student loan balance $11,500 at 5.5% APR, minimum $140. We have $3,500 in savings. Our goal is to save $6,000 for a house down payment by December 2027. Please never suggest touching Marco's 401k.",
    "What should we do with our extra money each month?"
  ], feedback: [] },
  { session: "session-2", date: "2026-11-09", title: "Sesión 2 · cambios (ES)", turns: [
    "Hola, soy Ana otra vez. La renta subió a $1,800 al mes. Prefiero pagar primero la deuda con el interés más alto.",
    "¿Cómo va nuestro plan?"
  ], feedback: [{ recId: "budget:trim-variable", accepted: false, note: "ya recortamos todo lo que se podía" }] },
  { session: "session-3", date: "2026-12-12", title: "Session 3 · life event (EN)", turns: [
    "Big news: we're having a baby in March! Daycare will cost about $1,100 a month starting in June. Our car insurance renewal of $640 is due January 15.",
    "Update our plan please."
  ], feedback: [] },
];
export const WHATIF_EXAMPLE = { label: "Two more bookkeeping clients at $300/month each", incomeDelta: 600 };
