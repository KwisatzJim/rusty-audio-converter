import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "")
  .replace(/\ncheckFfmpeg\(\);\s*$/, "");

class Element {
  children = [];
  handlers = {};
  classList = { add() {}, remove() {} };
  style = {};
  value = "";
  textContent = "";

  set innerHTML(value) {
    assert.equal(value, "", "Queue content must be rendered as text");
    this.children = [];
  }

  addEventListener(event, callback) {
    this.handlers[event] = callback;
  }

  appendChild(element) {
    this.children.push(element);
  }

  append(...elements) {
    this.children.push(...elements);
  }
}

function makeApp(invoke) {
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: get, createElement: () => new Element() },
    alert: () => assert.fail("Unexpected alert"),
    getCurrentWebview: () => ({ onDragDropEvent() {} }),
    invoke,
    listen() {},
  });
  vm.runInContext(source, context);
  vm.runInContext('ffmpegPath = "ffmpeg"; ffprobePath = "ffprobe"; formatSelect.value = "alac";', context);
  return { get, run: (code) => vm.runInContext(code, context) };
}

test("queue renders filenames and diagnostics as text", () => {
  const { get, run } = makeApp(() => assert.fail("Unexpected invocation"));
  run('addFiles([\'/tmp/<em>"sample".wav\']); queue[0].status = "error"; queue[0].error = "<b>diagnostic</b>"; renderQueue();');
  const [name, status] = get("queue-list").children[0].children[0].children;
  assert.equal(name.textContent, '<em>"sample".wav');
  assert.equal(name.title, '/tmp/<em>"sample".wav');
  assert.equal(status.textContent, "✗ <b>diagnostic</b>");
});

test("batch stays locked and ALAC jobs target M4A files", async () => {
  const calls = [];
  let resume;
  const { get, run } = makeApp((name, args) => {
    assert.equal(name, "convert_audio");
    calls.push(args.options.output_path);
    return calls.length === 1 ? new Promise((resolve) => { resume = resolve; }) : Promise.resolve();
  });
  run('addFiles(["/tmp/first.wav", "/tmp/second.wav"]);');
  const button = get("convert-btn");
  const pending = button.handlers.click();
  assert.equal(button.disabled, true);
  await button.handlers.click();
  assert.deepEqual(calls, ["/tmp/first.m4a"]);
  resume();
  await pending;
  assert.deepEqual(calls, ["/tmp/first.m4a", "/tmp/second.m4a"]);
});

test("jobs sharing a destination fail before invoking conversion", async () => {
  const { get, run } = makeApp(() => assert.fail("Duplicate jobs should never convert"));
  run('outputFolder = "/output"; addFiles(["/a/same.wav", "/b/same.flac"]);');
  await get("convert-btn").handlers.click();
  assert.equal(run('queue.every((item) => item.status === "error")'), true);
});
