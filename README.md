# Sky Warden

A boss fight on a floating island, for four players online with mouse and keyboard. A tank, a DPS, a sub-DPS and a healer bring down a stone giant that breaks the ground apart as they fight.

This is step 1 of the build: one player with the DPS blade against a Warden that only swipes and throws rocks. The other roles, online play and the breaking ground come in later steps.

The repository is named after an earlier idea for the game.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints. `npm test` checks the rules of the fight, and `npm run build` makes a production build that works from any folder on a website.

## Controls

| Action | Control |
| --- | --- |
| Look and aim | Mouse |
| Attack | Hold the left button |
| Parry | Right button |
| Move | W A S D |
| Dash | Shift |
| Jump | Space |
| Pause | Esc |

A gold ring closes on you before every hit. Press the right button when it meets the small ring at your feet. A parried hit does no damage, and a parried rock flies back at the Warden. A parry that stops nothing leaves you stuck for half a second.

## Playing alone

The full fight is meant for four. Until the others can join, the Warden has a tenth of its health and yours slowly comes back. Both numbers are under `solo` in `src/tuning.ts`.

## Where things are

- `src/tuning.ts` holds every speed, timer, distance and damage number. Change the feel of the game here.
- `src/sim` holds the rules. It runs at 60 steps a second and uses neither Three.js nor the browser, so a server can run the same code.
- `src/input` turns the mouse and keyboard into actions.
- `src/view` draws the game. It reads the game state and never changes it.
