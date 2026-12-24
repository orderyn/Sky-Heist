# Sky Heist

A party game for four players on one screen. Fight over one golden crown on floating islands that crumble as you play. The first player to hold the crown for 60 seconds in total wins.

This is step 1 of the build: one player, two islands, and all four moves. A gray dummy stands on the first island so there is something to shove.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints. `npm test` checks the movement rules, and `npm run build` makes a production build.

## Controls

| Action | Keyboard, left side | Keyboard, right side | Gamepad |
| --- | --- | --- | --- |
| Move | W A S D | Arrow keys | Left stick |
| Jump | Space | / | Bottom button |
| Dash | F | . | Right trigger |
| Shove | G | , | Left button |

C switches the crown on and off, and R puts everyone back at their start. Both are for testing and will be removed once the crown is in the game.

## Where things are

- `src/tuning.ts` holds every speed, timer and distance. Change the feel of the game here.
- `src/sim` holds the rules. It runs at 60 steps a second and uses no Three.js.
- `src/input` turns keyboards and gamepads into the same set of actions.
- `src/view` draws the game. It reads the game state and never changes it.
