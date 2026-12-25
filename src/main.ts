import { Controls } from './input/controls';
import { device, fillScreen, isPhone, watchDevice } from './input/device';
import { capturePointer } from './input/pointer';
import { onTap, TouchPad } from './input/touch';
import { type Line, LocalLine, SlowLine } from './online/line';
import { findRoute, forgetRoom, isInvited } from './online/route';
import { type Destination, Session } from './online/session';
import { BOSSES } from './sim/bosses';
import { ROLES } from './sim/roles';
import { Sound } from './sound/sound';
import { tuning } from './tuning';
import { wayOut } from './view/danger';
import { find, recall, remember, store } from './view/dom';
import { Hud } from './view/hud';
import { Moves } from './view/moves';
import { SceneView } from './view/scene';
import { type ScreenName, Screens, type Situation } from './view/screens';

/** How long the end of a fight stays in view before the results, in seconds. */
const RESULTS_AFTER = { won: 3, lost: 1.5 };
/** For trying out the game on a slow connection, in ms there and back. */
const TEST_LAG = 150;

watchDevice();
const canvas = find<HTMLCanvasElement>('game');
const lagSwitch = find<HTMLInputElement>('lag');
const scene = openView();
const hud = new Hud();
const sound = new Sound();
const moves = new Moves();
const controls = new Controls();
const touchPad = new TouchPad(find('touch'), find('stick'), controls);
const screens = new Screens(mainAction, otherAction, pickRole, pickPlace);
const tagSpot: SceneView['tagSpot'] = (at, height) => scene.tagSpot(at, height);

/** The role the player picked last, also on earlier visits. */
let favorite = ROLES.findIndex((role) => role === recall('role'));
if (favorite < 0) favorite = ROLES.indexOf('dps');
const now: Situation = {
  ...{ session: alone(), withFriends: false, route: 'found' },
  /** Where the player begins, or nothing for right where they are. */
  goesTo: [...BOSSES, 'village' as const].find((place) => place === recall('place')) ?? 'village',
};
/** The clock for playing alone, in ms. It stops while the menu is open. */
let ownTime = 0;
/** True while no menu is open. */
let playing = false;
let overFor = 0;
/** Whether the player has seen the results of the last fight. */
let resultsSeen = false;

function openView(): SceneView {
  try {
    return new SceneView(canvas);
  } catch (error) {
    // Nothing else can start without it.
    find('title').textContent = 'Sky Warden';
    find('summary').textContent =
      'This browser cannot show 3D graphics, so the game cannot start. Turn on hardware acceleration in its settings, or try another browser.';
    find('middle').hidden = find('actions').hidden = true;
    throw error;
  }
}

function withTestLag(line: Line): Line {
  return lagSwitch.checked ? new SlowLine(line, TEST_LAG) : line;
}

function openSession(id: string, line: Line): Session {
  const session = new Session(id, withTestLag(line));
  session.pickRole(favorite);
  return session;
}

function alone(): Session {
  return openSession('me', new LocalLine());
}

function pickRole(seat: number): void {
  favorite = seat;
  store('role', ROLES[seat]!);
  now.session.pickRole(seat);
}

function pickPlace(place: Destination): void {
  // Another click on the same one takes it back, for whoever is already out there.
  const canStay = now.session.round > 0 || now.session.roams;
  now.goesTo = place === now.goesTo && canStay ? undefined : place;
  store('place', place);
  // Friends see their next boss change, so for them it takes a challenge.
  if (place !== 'village' && !now.withFriends) now.session.pickBoss(place);
}

function use(session: Session, withFriends: boolean): void {
  now.session.leave();
  now.session = session;
  now.withFriends = withFriends;
  resultsSeen = false;
  faceWarden();
}

/** Turns the view the way the player looks. */
function faceAhead(): void {
  controls.face(now.session.player.facing);
}

/** Turns the view to the middle of the island. */
function faceWarden(): void {
  const { x, z } = now.session.player.position;
  controls.face({ x: -x, z: -z });
}

function mainAction(): void {
  if (screens.current === 'start') void meetFriends();
  else void play();
}

function otherAction(): void {
  if (screens.current === 'start') {
    use(alone(), false);
    screens.show('team');
    return;
  }
  if (now.withFriends) forgetRoom();
  now.route = 'found';
  use(alone(), false);
  screens.show('start');
}

async function meetFriends(): Promise<void> {
  use(alone(), true);
  now.route = 'looking';
  screens.show('team');
  const { session } = now;
  const route = await findRoute().catch(() => undefined);
  // The player may have gone back in the meantime.
  if (now.session !== session) {
    route?.line.close();
    return;
  }
  now.route = route ? 'found' : 'none';
  if (route) use(openSession(route.id, route.line), true);
}

async function play(): Promise<void> {
  const { session } = now;
  // Without the capture the game still works, but the mouse can run out of room.
  const captured = device.byTouch || (await capturePointer(canvas));
  if (device.byTouch) void fillScreen();
  if (now.session !== session) {
    document.exitPointerLock();
    return;
  }
  find('no-capture').hidden = captured;
  // Whoever lost a fight wants the next try at once.
  const again = screens.current === 'lost' && !now.goesTo;
  session.enter(now.goesTo);
  if (again) session.challenge();
  now.goesTo = undefined;
  controls.listen(true);
  screens.show(undefined);
  playing = true;
}

/** Goes to the fight that is on, or says yes to one, or calls for one. */
function answer(): void {
  const { session } = now;
  if (session.room?.outcome === 'fighting') session.enter();
  else if (session.wants > session.round) session.hurry = session.waitingFor.length > 0;
  else if (session.callers.length > 0) session.join();
  else if (session.near) session.challenge(session.near);
}

/** The same with F, which is for a special skill while monsters are around. */
function answerByKey(): void {
  if (now.session.roams && !now.session.hunting) answer();
}

function openMenu(screen: ScreenName): void {
  if (!playing) return;
  playing = false;
  now.session.away = true;
  controls.listen(false);
  touchPad.reset();
  if (document.pointerLockElement) document.exitPointerLock();
  screens.show(screen);
}

const pause = () => openMenu(now.withFriends ? 'team' : 'paused');

document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement) pause();
});
// The Back button of an Android phone only leaves the full screen at first.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && device.byTouch) pause();
});
addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  sound.hush(document.hidden);
  if (!document.hidden) return;
  pause();
  now.session.stepOut(now.withFriends ? performance.now() : ownTime);
});
addEventListener('keydown', ({ code, repeat }) => {
  // With the mouse captured, the browser handles Esc itself.
  if (code === 'Escape') pause();
  if (code === 'Enter' && playing && now.session.waitingFor.length > 0) now.session.hurry = true;
  if (code === 'KeyF' && playing && !repeat) answerByKey();
  if (code === 'KeyQ' && playing && !repeat) now.session.pointOut(controls.read());
});
onTap(find('open-menu'), pause);
onTap(find('ping'), () => now.session.pointOut(controls.read()));
onTap(find('journey'), answer);
// A link to another room only changes the end of the address, which loads nothing by itself.
addEventListener('hashchange', () => {
  if (isInvited()) location.reload();
});

const simple = find<HTMLInputElement>('simple');
simple.checked = (recall('simple') ?? (isPhone ? 'yes' : 'no')) === 'yes';
const applySimple = () => scene.simplify(simple.checked);
simple.addEventListener('change', () => {
  store('simple', simple.checked ? 'yes' : 'no');
  applySimple();
});
applySimple();

const speed = find<HTMLInputElement>('mouse-speed');
// Each whole number on the slider doubles the speed, so both ends are equally fine to adjust.
const applySpeed = () => (controls.speed = 2 ** speed.valueAsNumber);
remember(speed);
speed.addEventListener('input', applySpeed);
applySpeed();

const volume = find<HTMLInputElement>('sound');
const musicVolume = find<HTMLInputElement>('music');
let muted = recall('muted') === 'yes';

function applyVolumes(): void {
  const [effects, music] = [volume, musicVolume].map((slider) => (muted ? 0 : slider.valueAsNumber));
  sound.setVolumes({ effects: effects!, music: music! });
  find('muted').hidden = !muted;
}

function mute(isMuted: boolean): void {
  muted = isMuted;
  store('muted', muted ? 'yes' : 'no');
  applyVolumes();
}

for (const slider of [volume, musicVolume]) {
  remember(slider);
  slider.addEventListener('input', () => mute(false));
}
volume.addEventListener('change', () => sound.play('notice'));
applyVolumes();

// On a touchscreen, a browser only allows sound once the finger is up again.
for (const press of ['pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(press, () => sound.start(), true);
addEventListener('click', ({ target }) => {
  if (target instanceof Element && target.closest('button')) sound.play('click');
});
addEventListener('keydown', ({ code, repeat, target, ctrlKey, metaKey, altKey }) => {
  const isTyping = target instanceof HTMLInputElement && target.type === 'text';
  if (code !== 'KeyM' || repeat || isTyping || ctrlKey || metaKey || altKey) return;
  mute(!muted);
  hud.tell(muted ? 'Sound off' : 'Sound on');
});

let lastFrame = performance.now();

function frame(time: number): void {
  // A long stall is dropped rather than played back at speed. The first frame can carry an older time.
  const elapsed = Math.max(0, Math.min(time - lastFrame, 100)) / 1000;
  lastFrame = time;
  const { session, withFriends } = now;
  if (playing || !session.fighting) ownTime += elapsed * 1000;

  session.name = screens.name;
  const events = session.advance(withFriends ? time : ownTime, playing ? readControls : undefined);
  for (const event of events) {
    if (event.type === 'began') resultsSeen = false;
    const mine = 'seat' in event && event.seat === session.me.seat;
    if (mine && event.type === 'returned') faceWarden();
    if (mine && event.type === 'arrived') faceAhead();
    scene.react(event, session);
    hud.react(event, mine, session, tagSpot);
    sound.react(event, session);
  }

  if (withFriends && session.watching) {
    const { x, z } = session.me.at;
    controls.easeTo({ x: -x, z: -z }, elapsed);
  }
  // Two thumbs cannot run, attack and keep looking at the boss all at once.
  if (device.byTouch && playing && controls.isAttacking && !touchPad.isTurning) {
    const target = session.targetAhead(controls.read());
    if (target) controls.easeTo(target, elapsed, tuning.touch.follow);
  }
  const spot = playing ? session.circleSpot(controls.read()) : undefined;
  const steps = moves.look([session.me, ...session.team], elapsed);
  for (const move of steps) {
    sound.move(move, session);
    if (move.figure === session.me) hud.move(move);
  }
  const way = playing ? wayOut(session) : undefined;
  const view = { look: controls.look, menuWidth: screens.width, spot, way, moves: steps, byTouch: device.byTouch };
  scene.draw(session, view, elapsed);
  sound.update(session, { look: controls.look, way, playing }, elapsed);
  hud.show(playing);
  if (playing) hud.draw(session, controls.look.turn, tagSpot, elapsed);
  screens.draw(now);
  followRounds(elapsed);
  requestAnimationFrame(frame);
}

function readControls() {
  const actions = controls.read();
  controls.endStep();
  return actions;
}

/** Shows the results when a fight is over, and moves on when the team has gone on without the player. */
function followRounds(elapsed: number): void {
  const { session } = now;
  if (!session.room) return;
  const { outcome, round } = session.room;
  const over = (outcome === 'won' || outcome === 'lost') && session.wants === round;
  overFor = over ? overFor + elapsed : 0;
  if (over && overFor >= RESULTS_AFTER[outcome] && !resultsSeen) {
    resultsSeen = true;
    if (playing) openMenu(outcome);
    else screens.show(outcome);
  }
  if (outcome !== 'fighting' || session.wants >= round) return;
  // Somebody out in the world can finish what they are doing first.
  if (playing && !session.roams) session.enter();
  else if (screens.current === 'won' || screens.current === 'lost') screens.show('team');
}

faceWarden();
screens.show('start');
if (isInvited()) void meetFriends();
requestAnimationFrame(frame);
