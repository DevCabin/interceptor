const {readFileSync, statSync} = require("node:fs");
const {join} = require("node:path");
const {runInContext, createContext} = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const root = join(__dirname, "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const script = html.match(/<script>([\s\S]+)<\/script>/)[1];

function boot(saved = null, playRejected = false, AudioContext) {
  const canvasContext = new Proxy({}, {
    get(obj, key) { return obj[key] ?? (() => ({ addColorStop() {}, width: 0 })); },
  });
  function element() {
    const events = {};
    return {
      attrs: {}, getContext: () => canvasContext,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }),
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(key, fn) { events[key] = fn; },
      fire(key, event = {}) { events[key]?.({ preventDefault() {}, ...event }); },
    };
  }
  const soundtrack = {
    readyState: 4, currentTime: 0, playing: false, starts: 0,
    play() {
      this.starts++;
      if (playRejected) return Promise.reject(new Error("autoplay blocked"));
      this.playing = true;
      return Promise.resolve();
    },
    pause() { this.playing = false; },
  };
  const nodes = {
    game: element(), soundtrack, "music-toggle": element(), "sfx-toggle": element(),
  };
  const document = Object.assign(element(), {
    getElementById: id => nodes[id], createElement: () => element(), documentElement: {},
    hidden: false,
  });
  const window = Object.assign(element(), { innerWidth: 800, innerHeight: 400, AudioContext });
  const prefs = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  const context = createContext({
    document, window, localStorage: prefs, navigator: { userAgent: "" },
    requestAnimationFrame() {}, setTimeout() {},
  });
  runInContext(script, context);
  return {
    soundtrack, document, nodes, window, prefs,
    setEngine: (speed, running) => runInContext(`AudioSys.ensure(); AudioSys.engine(${speed}, ${running});`, context),
    state: () => window.__test.G.state,
    key: code => window.fire("keydown", {code}),
    tick: () => runInContext("update(1/60)", context),
  };
}

test("the game ships a local MP3 with loop and no autoplay", () => {
  const audio = html.match(/<audio id="soundtrack"[^>]+>/)?.[0];
  assert.match(audio, /src="assets\/neon-groove\.mp3"/);
  assert.match(audio, /\bloop\b/);
  assert.match(audio, /preload="none"/);
  assert.doesNotMatch(audio, /autoplay/);
  assert.ok(statSync(join(root, "assets/neon-groove.mp3")).size > 1024);
});

test("a canvas tap starts the soundtrack; pause, resume and replay follow the game", () => {
  const app = boot();
  assert.equal(app.soundtrack.starts, 0);
  app.nodes.game.fire("pointerdown", { clientX: 400, clientY: 230 });
  assert.equal(app.state(), "play");
  assert.equal(app.soundtrack.playing, true);
  app.soundtrack.currentTime = 20;
  app.key("KeyP");
  assert.equal(app.state(), "pause");
  assert.equal(app.soundtrack.playing, false);
  app.key("KeyP");
  assert.equal(app.soundtrack.playing, true);
  assert.equal(app.soundtrack.currentTime, 20);
  app.window.__test.setArmor(0);
  app.tick();
  assert.equal(app.state(), "over");
  assert.equal(app.soundtrack.playing, false);
  app.key("Space");
  assert.equal(app.state(), "play");
  assert.equal(app.soundtrack.currentTime, 0);
});

test("Music and SFX are independent, accessible controls and persist", () => {
  const app = boot();
  app.key("Space");
  app.nodes["sfx-toggle"].fire("click");
  assert.equal(app.nodes["sfx-toggle"].attrs["aria-pressed"], "false");
  assert.equal(app.nodes["music-toggle"].attrs["aria-pressed"], "true");
  assert.equal(app.soundtrack.playing, true);
  app.key("KeyK");
  assert.equal(app.nodes["music-toggle"].attrs["aria-pressed"], "false");
  assert.equal(app.soundtrack.playing, false);
  app.key("KeyM");
  assert.equal(app.nodes["sfx-toggle"].attrs["aria-pressed"], "true");
  assert.equal(app.soundtrack.playing, false);
  const reload = boot(app.prefs.getItem());
  assert.equal(reload.nodes["music-toggle"].attrs["aria-pressed"], "false");
  assert.equal(reload.nodes["sfx-toggle"].attrs["aria-pressed"], "true");
  reload.key("Space");
  assert.equal(reload.soundtrack.starts, 0);
  reload.nodes["music-toggle"].fire("click");
  assert.equal(reload.soundtrack.playing, true);
  reload.document.hidden = true;
  reload.document.fire("visibilitychange");
  assert.equal(reload.state(), "pause");
  assert.equal(reload.soundtrack.playing, false);
});

test("saved legacy mute is respected; blocked music does not block driving", async () => {
  const old = boot('{"hi":100,"mute":true}');
  old.key("Space");
  assert.equal(old.soundtrack.starts, 0);
  assert.equal(old.nodes["sfx-toggle"].attrs["aria-pressed"], "false");
  assert.equal(old.nodes["music-toggle"].attrs["aria-pressed"], "false");
  const blocked = boot(null, true);
  blocked.key("Space");
  await Promise.resolve();
  assert.equal(blocked.state(), "play");
  assert.equal(blocked.soundtrack.playing, false);
});


test("only the engine bed is reduced and it still rises with speed", () => {
  const gains = [];
  const param = () => ({value:0, setTargetAtTime(next) { this.value=next; }});
  class FakeAudio {
    createGain() { const gain=param();gains.push(gain);return {gain,connect() {}}; }
    createOscillator() { return {frequency:param(),connect() {},start() {}}; }
    createBiquadFilter() { return {frequency:param(),connect() {}}; }
  }
  const app=boot(null,false,FakeAudio);
  app.setEngine(0,true);
  assert.equal(gains[0].value,0.55);
  assert.ok(Math.abs(gains[1].value-0.018)<1e-9);
  app.setEngine(1,true);
  assert.ok(Math.abs(gains[1].value-0.038)<1e-9);
  app.setEngine(1,false);
  assert.equal(gains[1].value,0);
});
