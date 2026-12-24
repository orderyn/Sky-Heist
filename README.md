# Sky Warden

A boss fight on a floating island, for four players online with mouse and keyboard. A tank, a DPS, a sub-DPS and a healer bring down a stone giant that breaks the ground apart as they fight.

This is step 4 of the build: the four roles against the first of the Warden's three phases, with two of its big attacks and ground that falls away. The other two phases come in later steps.

The repository is named after an earlier idea for the game.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints. `npm test` checks the rules of the fight, the online play and the server.

## The four roles

A fight always has all four. The computer plays every role that nobody picked, so any role can be tried alone.

| Role | Attack | Skill |
| --- | --- | --- |
| Tank | Shield. Every hit keeps the Warden's eyes on the tank | Bulwark: a wide shield that blocks swipes, rocks and Slams for the people behind it |
| DPS | Blade. Half as much damage again from behind | Breaker: one heavy blow that shatters the cracks, for 100 more damage each |
| Sub-DPS | Bow. Every arrow leaves a crack in the Warden, up to five | Volley: three cracks at once |
| Healer | Light. Every hit also heals the teammate who needs it most | Mend: a circle that heals everyone in it and brings back the ground there |

A player at zero health is down. A teammate who stays inside the ring around them for three seconds gets them back up, and the healer needs half that time. The fight is lost when all four are down.

## The big attacks

Tiles turn red before the ground is hit. They fill up until the moment it happens, and the dark ones fall away after it. A callout under the Warden's health tells each role what to do, starting six seconds before the tiles turn red.

| Attack | What it does | What the team does |
| --- | --- | --- |
| Crushing Slam | A fist hits the 19 tiles in front of the Warden for 100 damage, and the seven in the middle fall | The tank parries it. The ground holds, and the Warden reels for four seconds and takes half as much damage again. Everyone else gets off the red tiles |
| Shockmarks | A red patch follows every player for four seconds, hits for 30 damage and falls two seconds later. Nothing stops it | Everyone leads their own patch to an edge, and the healer mends the hole that matters most |

Fallen ground grows back after 20 seconds, or at once under a Mend. A fall costs 30 health.

## Play with friends

Choose **Play with friends** and send the link it shows to up to three others. The link leads to your copy of the game, so they have to be able to reach it. To let people on your own network in, start it with `npm run dev -- --host` and open the network address it prints.

For everyone else, the game needs a server that stays on:

```bash
npm run build
```

```bash
npm start
```

This serves the game and its rooms on port 8080, or on the one in `PORT`. Put it behind HTTPS like any website, and let WebSocket connections through. A room lasts for as long as somebody is in it, and nothing is stored.

The files in `dist` also work as a Claude artifact that declares the `room` capability. Everyone who has the page open can then play together without a server, because one player's computer runs the fight for the others. When that player leaves, the next one takes over.

## Controls

| Action | Control |
| --- | --- |
| Look and aim | Mouse |
| Attack | Hold the left button |
| Parry | Right button |
| Skill | E |
| Move | W A S D |
| Dash | Shift |
| Jump | Space |
| Menu | Esc |

A gold ring closes on you before every hit that you can parry. Press the right button when it meets the small ring at your feet. A parried hit does no damage, and a parried rock flies back at the Warden. A parry that stops nothing leaves you stuck for half a second.

## Until the other phases are built

The full fight is meant to have three phases and five big attacks. For now it is won at the end of the first phase, when the Warden has lost 15,000 health. That number and the times of the big attacks are under `phase` in `src/tuning.ts`.

## How it stays fair with lag

Each player's own computer decides where that player is and whether they parried, dodged or hit, so lag cannot turn a well-timed parry into a hit. The room decides what the Warden does, how much health everyone has, how many cracks there are and how the fight ends. It also plays the stand-ins, which take over from anyone who loses the connection or keeps a menu open for three seconds. It settles every attack a moment before the attack starts, so the full warning still shows when messages are slow.

The start menu has a switch that adds 150 ms of lag, to try this out alone.

## Where things are

- `src/tuning.ts` holds every speed, timer, distance and damage number. Change the feel of the game here.
- `src/sim` holds the rules. It runs at 60 steps a second and uses neither Three.js nor the browser, so the server runs the same code.
- `src/online` holds the room that a team shares, and each player's side of it. `line.ts`, `socket-line.ts` and `page-line.ts` are the ways to reach a room: in the same page, on a server, or on a Claude page.
- `server` serves the game and runs the rooms.
- `src/input` turns the mouse and keyboard into actions.
- `src/view` draws the game and its menus. It reads the game state and never changes it.
