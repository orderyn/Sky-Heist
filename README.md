# Sky Warden

Boss fights in a small open world in the sky, for four players online, on computers, phones and tablets. A tank, a DPS, a sub-DPS and a healer bring down stone giants that break the ground apart as they fight.

The world has a village, a mill, a castle, a temple, woods, a lake and a river. Roads lead from the village to three bridges, and across each one waits a boss with three phases, its own big attacks and its own look, sound and music. Small monsters live in camps along the first road, and beating them makes your hero stronger and drops equipment. A win takes two to four minutes, depending on the boss. The numbers behind it were set with computer-steered teams, so expect to adjust some of them in `src/tuning.ts` once real teams have played.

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

| Role | Attack | First skill (E) | Second skill (R) |
| --- | --- | --- | --- |
| Tank | Shield. Every hit keeps the boss's eyes on the tank | Bulwark: a wide shield that covers the people behind it from swipes, rocks, a Slam, a blast, fire and wind | Shield Throw: hits from afar, makes two cracks and holds the boss's eyes for 8 seconds |
| DPS | Blade. Half as much damage again from behind | Breaker: one heavy blow that shatters the cracks, for 100 more damage each | Frenzy: attacks twice as fast for 4 seconds |
| Sub-DPS | Bow. Every arrow leaves a crack in what it hits, up to five | Volley: three cracks at once in everything ahead | Weak Spot: everyone does 30% more damage to one target for 6 seconds |
| Healer | Light. Every hit also heals the teammate who needs it most | Mend: a circle that heals everyone in it and brings back the ground there, or puts out a fire | Barrier: takes the next 40 damage for everyone on the team, for up to 8 seconds |

### Special skills

Hits, parries and blocks fill a gold meter. When it is full, a player can use one of their two special skills, which empties it. Nothing can hurt anyone while they cast one.

| Role | F | G |
| --- | --- | --- |
| Tank | Worldbreaker: drops a mountain on the boss, which cracks it and stuns it for three seconds | Stopped Clock: time stands still for the boss for six and a half seconds, and all its attacks are gone |
| DPS | Crimson Domain: locks the boss in a red dome and cuts it to pieces | Skycleave: splits the whole sky in one cut, and does more damage for each crack |
| Sub-DPS | Singularity: opens a black hole over the boss | Explosion: one huge blast after a long chant |
| Healer | Zenith: drops a sun on the boss, and heals the team for 60 | Lifewind: gets everyone back up at full health, and brings back all the ground that can come back |

Their numbers are in `src/tuning.ts` under `specials`.

A player at zero health is down. A teammate who stays inside the ring around them for three seconds gets them back up, and the healer needs half that time.

## Small monsters

Eight camps lie along the road to the Warden, with four to seven monsters in each. Smoke and a tent on the small map show where they are, and the road and the village are safe. Each one gives experience, and one in ten drops an item.

| Monster | Health | What it does | What it is good for |
| --- | --- | --- | --- |
| Mossling | 120 | Runs up and swipes for 8 damage, with a gold ring | Learning to parry |
| Slinger | 100 | Throws rocks from afar for 9 damage, also with a gold ring | A parried rock flies back and does 70 damage to it |

- A monster goes after anyone within 12 metres, and gives up when they are 25 metres from its camp.
- Hits on one player are at least 0.9 seconds apart, however many monsters there are.
- All skills work out there, the special ones too. While monsters are around, F is a special skill and not a challenge.
- Health comes back after five seconds without a hit. Whoever goes down gets up in the village a moment later and loses nothing.
- Each monster comes back to its camp two minutes after it was beaten, also while players are there. It only waits for someone who stands right on its spot.
- The tank does 2.5 times, the sub-DPS twice and the healer three times their usual damage to small monsters, so that every role can hunt alone.

The numbers are in `src/tuning.ts` under `hunt`.

## Levels and the skill tree

Every player has one hero with one level, whichever role they pick.

- There are 30 levels. Each one after the first adds 2% to health, damage and healing, and gives a point for the skill tree.
- A small monster gives its experience in full to everyone within 40 metres. The camps go from level 1 near the village to level 6 near the Warden, and monsters five levels below you give half as much, ten levels below nothing.
- A win over a boss that you walked to counts as much as ten minutes among monsters. The first win over each boss gives one more point.
- A boss picked in the menu is for practice: no level, no skill tree and no equipment, and nothing to gain.
- Stand-ins get the average level of the players, and plain equipment.

The skill tree has 120 nodes, and all four roles share it. Each role starts at its own corner, has the same number of points and keeps its own choice, so changing roles costs nothing. A point takes a node next to one you have. Small nodes add a few percent, the 24 large ones change a skill, and the eight keystones, such as Glass Blade, give a lot and take something for it. Taking points back is free up to level 10, and costs 2 shards each after that. It opens from the menu, but not during a fight.

The rules are in `src/hero`, and the numbers in `src/tuning.ts` under `levels`, `large` and `keystones`.

## Equipment and the forge

A hero wears six items: a weapon, a helmet, armor, boots, a ring and an amulet. A weapon belongs to one role, so each role has its own, and all roles share the rest.

| Rarity | Color | Extra values | Share of drops | Shards |
| --- | --- | --- | --- | --- |
| Normal | White | None | 60% | 1 |
| Magic | Blue | 1 or 2 | 32% | 2 |
| Rare | Yellow | 3 or 4 | 8% | 6 |
| Unique | Orange | One special rule | Only from bosses | 20 |

- Only you see what drops for you. An item stays on the ground for three minutes, and you pick it up by walking over it. The first one for an empty place goes right on.
- A win over a boss that you walked to gives each player two items, at least one of them rare. One win in eight over the Warden also gives a unique one, and the twelfth without one always does. There are two so far: Stoneheart and Keeper’s Fist.
- The bag holds 24 items. I opens it, or the button in the menu. A green arrow marks what is better than what you wear.
- Breaking an item gives shards. A switch does that by itself for normal and magic items as soon as they drop.
- The forge stands next to the well in the village. It swaps an extra value for a new random one (6 shards), adds one up to the limit of the rarity (10), or raises an item to your level (15).
- Better weapons glow, so friends can see them.

At the last level, good equipment is worth about 1.7 times the damage and 1.5 times the health. The bosses have no levels yet, so they get easier for a hero with good equipment. The rules are in `src/hero/gear.ts` and `src/hero/haul.ts`, and the numbers in `src/tuning.ts` under `gear`.

## Where heroes are kept

A server keeps the heroes in one small database file. There is no sign-up: the browser remembers its hero, and a code of four words opens the same hero on another device. The server decides what a hero learns, what drops for them, and what the forge does. Without a server that can keep heroes, such as on a Claude page, a hero lives only in that browser.

## The three bosses

Follow a road from the village to a bridge, or pick a boss in the menu to start right in front of it. Whoever presses F near a boss calls the whole team to that fight, wherever they are, and the others press F to go along. The Ember King is the hardest of the three for now. The Storm Herald attacks fastest, but it has less health and hits a little less hard than the Ember King.

| Boss | Health | Damage | What it is about |
| --- | --- | --- | --- |
| The Warden | 42,000 | As in the table below | The one to start with. The tank parries its Slam, and the island splits in three at the end |
| The Ember King | 70,000 | 45% more | Fire that only a Bulwark stops, burning rocks that need one player under each, and ground that burns. The edge of the island falls at the end |
| The Storm Herald | 50,000 | 39% more | Waves to jump over and a wind that blows everyone toward the edge, next to a Slam and a Grasp. The island splits in three at the end |

Their phases and the order of their big attacks are in `src/tuning.ts` under `bosses`.

## The three phases of the Warden

| Phase | Starts at | What happens to the ground | Big attacks |
| --- | --- | --- | --- |
| 1 | Full health | Patches fall away and grow back | Crushing Slam, Shockmarks |
| 2 | 70% of the Warden's health | Three pillars rise | Pillars, Grasp, Crushing Slam |
| 3 | 30% | It splits into three islands | Crushing Slam, Shockmarks, Skyfall |

Each phase repeats its big attacks in the same order until the Warden is low enough for the next one. Between two phases the ground changes for five seconds, and nobody can hurt the Warden in that time.

The fight is won when the Warden has no health left. It is lost when all four players are down, or when the last of the three islands falls.

## The big attacks

Tiles turn red before the ground is hit. They fill up until the moment it happens, and the dark ones fall away after it. A callout under the boss's health tells each role what to do, starting six seconds before the tiles turn red.

| Attack | What it does | What the team does |
| --- | --- | --- |
| Crushing Slam | A fist hits the 37 tiles in front of the Warden for 100 damage, and the seven in the middle fall | The tank parries it. The ground holds, and the Warden reels for four seconds and takes half as much damage again. Everyone else gets off the red tiles |
| Shockmarks | A red patch follows every player for four seconds, hits for 30 damage and falls two seconds later. Nothing stops it | Everyone leads their own patch to an edge, and the healer mends the hole that matters most |
| Pillars | Three pillars keep the Warden from all damage. After eight seconds, a blast hits everyone without cover for 90 damage | Everyone hides behind a pillar. After the blast, the team breaks all three within six seconds of each other, or the first one grows back. The Warden then reels for eight seconds |
| Grasp | The tile under one player shakes for a second. Then a hand comes up, holds them and takes 10 health a second. It never goes for the tank | A dash gets away from it when the tile turns white. If the hand catches them, the others have eight seconds to break it before it throws them off the island |
| Skyfall | Arrows light up the island the Warden is facing, and six seconds later a rock lands there for 240 damage. Three seconds after that, the island falls for good | The tank picks the island by where they stand. Everyone gathers there to share the damage, and then jumps to the next one. If nobody is there, all four take 80 damage |
| Fire Breath | Fire comes out of the Ember King's mouth over everything in front of it, for 80 damage, and the ground there burns for 11 seconds | The tank turns it away from the team and raises Bulwark. The boss then reels as after a Slam, and nothing burns. Everyone else gets out of its sight |
| Meteors | Four small rocks come down around the Ember King. Each does 25 damage to those under it. One that nobody catches does 35 to everyone, and the ground burns there | One player stands under each. The edge of its tiles takes the color of whoever is there |
| Shockwaves | Two waves run over the ground from the Storm Herald to the edge, for 30 damage each | Everyone jumps when a wave reaches them. It reaches those who are farther away later |
| Gale | A wind blows everyone away from the Storm Herald for 3.5 seconds, while it goes on swiping and throwing | Everyone gets close before it starts and runs toward the boss, or stands behind the tank's Bulwark |

A fallen patch grows back after 20 seconds, or at once under a Mend. All of them come back when a new phase starts and when the pillars rise. What the split or a Skyfall takes is gone for good. A fall costs 30 health.

## Play with friends

Choose **Play with friends** and send the link it shows to up to three others. The link leads to your copy of the game, so they have to be able to reach it. To let people on your own network in, start it with `npm run dev -- --host` and open the network address it prints.

For everyone else, the game needs a server that stays on. [DEPLOY.md](DEPLOY.md) shows how to run it on your own server with Docker and HTTPS, from an image that GitHub builds on every push, and how to let the server update itself.

Without Docker, build it and start it:

```bash
npm run build
```

```bash
npm start
```

This serves the game and its rooms on port 8080, or on the one in `PORT`. Put it behind HTTPS like any website, and let WebSocket connections through. A room lasts for as long as somebody is in it. The heroes of the players go into the folder in `HEROES`. Without one, the server forgets them when it stops.

The files in `dist` also work as a Claude artifact that declares the `room` capability. Everyone who has the page open can then play together without a server, because one player's computer runs the fight for the others. When that player leaves, the next one takes over.

## Controls

| Action | Control |
| --- | --- |
| Look and aim | Mouse |
| Attack | Hold the left button |
| Parry | Right button |
| Skills | E and R |
| Special skills, with a full meter | F and G |
| Challenge a boss, or go along with a friend | F, out in the world |
| Move | W A S D |
| Dash | Shift |
| Jump | Space |
| Point something out to the team | Q |
| Sound on or off | M |
| Equipment | I |
| Menu | Esc |

A gold ring closes on you before every hit that you can parry. Press the right button when it meets the small ring at your feet. A parried hit does no damage, and a parried rock flies back at the Warden. A parry that stops nothing leaves you stuck for half a second.

### On a phone or tablet

Open the same address in the phone's browser and hold it sideways. Players on phones and on computers can be in one team.

| Action | Control |
| --- | --- |
| Move | Left thumb, anywhere on the left |
| Look and aim | Slide on the right, also from a button you are holding |
| Attack | Hold the big button. The view then turns to your target by itself |
| Parry, jump, dash, skills | Their own buttons around it |
| Special skills | The two wide buttons, which fill up like the meter |
| Challenge a boss, or go along with a friend | Tap the sign at the top |
| Point something out, or open the menu | The two buttons beside the small map |

Fingers are less exact than a mouse, so whoever plays with them gets some help: a parry works for 0.08 seconds longer, and attacks lock on to a target up to 28 degrees away instead of 10. Both numbers are in `src/tuning.ts` under `touch`.

Android phones switch to full screen. Safari on an iPhone does not let a page do that, but a page added to the Home Screen opens without the bars.

Phones start with a simpler picture that has less grass, plainer trees and clouds, softer shadows and fewer sparks. A switch in the menu turns it on or off on any device.

### In a fight

Q marks whatever you aim at for the whole team for five seconds: the Warden, a pillar, the hand, a teammate or a spot on the ground. The small map shows the ground from above, always turned the way you look.

New players see the keys one at a time until they have used each of them, and which button to press at the end of a gold ring until they have parried three times. Whenever you stand in the wrong place, an alarm sounds and arrows at your feet lead the way out. The menu has sliders for the sound, the music and how fast the view turns.

## How it stays fair with lag

Each player's own computer decides where that player is and whether they parried, dodged or hit, so lag cannot turn a well-timed parry into a hit. The room decides what the Warden does, how much health everyone has, how many cracks there are and how the fight ends. It also plays the stand-ins, which take over from anyone who loses the connection or keeps a menu open for three seconds. It settles every attack a moment before the attack starts, so the full warning still shows when messages are slow.

The start menu has a switch that adds 150 ms of lag, to try this out alone.

## Where things are

- `src/tuning.ts` holds every speed, timer, distance and damage number, and the order of the big attacks in each phase. Change the feel of the game here.
- `src/sim` holds the rules. It runs at 60 steps a second and uses neither Three.js nor the browser, so the server runs the same code.
- `src/sim/world.ts` is the open world: the shape of the land, the roads, and where every house and tree is.
- `src/hero` holds the levels, the skill tree and the equipment, and how strong they make a hero.
- `src/online` holds the room that a team shares, and each player's side of it. `line.ts`, `socket-line.ts` and `page-line.ts` are the ways to reach a room: in the same page, on a server, or on a Claude page.
- `server` serves the game, runs the rooms and keeps the heroes.
- `src/input` turns the mouse, the keyboard and touches into actions.
- `src/view` draws the game and its menus. It reads the game state and never changes it. The special skills are in `specials.ts`, made of the parts in `spell-parts.ts`.
- `src/assets/people.ts` holds the body and the recorded movements of the people. `node tools/bake-people.mjs <folder>` makes it from the two libraries named below. `clips.ts` in `src/view` reads it, `mover.ts` blends the movements, and `body.ts` puts the clothes on. So far only the DPS uses it, and the other three roles are still made of simple shapes.
- `src/sound` makes every sound and plays the music. Both are made while the game runs, so there are no sound files.

The game draws fewer pixels by itself when a computer cannot keep up, and goes back when that does not help.

## Thanks

The movements and the body under the clothes of the DPS come from [Universal Animation Library](https://opengameart.org/content/universal-animation-library) and [Universal Animation Library 2](https://opengameart.org/content/universal-animation-library-2) by Quaternius. Both are free for any use (CC0).
