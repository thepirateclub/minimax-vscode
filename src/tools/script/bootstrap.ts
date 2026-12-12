// The bootstrap of a script of programmatic tool calling. It runs in a
// process of its own: the host sends the program, the program calls the
// tools through the channel, the host gets the output.
//
// The program lives in a context of node:vm without require, process and
// files. Nothing of the host realm reaches it: the functions it can call
// are created inside the context, they take and return only strings, and
// the host never touches a promise of the context (a program that replaced
// Promise.prototype.then would otherwise get the functions of the host).
export const SCRIPT_BOOTSTRAP = String.raw`'use strict';
const vm = require('vm');

// Everything the program can reach is built here, inside its context.
const SETUP = '(function (bridge, logs, finish) {' +
  "'use strict';" +
  // The frames of the host on the stack of a synchronous error would be
  // visible to a prepareStackTrace hook of the program.
  'Object.defineProperty(Error, "prepareStackTrace", { value: undefined, writable: false, configurable: false });' +
  'function call(name, input) {' +
    'return new Promise(function (resolve, reject) {' +
      'let payload;' +
      'try {' +
        'payload = JSON.stringify(input === undefined ? {} : input);' +
      '} catch (error) {' +
        'reject(new Error("The input of " + name + " cannot be sent: " + (error && error.message)));' +
        'return;' +
      '}' +
      'if (typeof payload !== "string") {' +
        'reject(new Error("The input of " + name + " must be an object"));' +
        'return;' +
      '}' +
      'bridge(name, payload).then(' +
        'function (reply) {' +
          'let parsed;' +
          'try {' +
            'parsed = JSON.parse(reply);' +
          '} catch (error) {' +
            'reject(new Error("The answer of " + name + " is broken"));' +
            'return;' +
          '}' +
          'if (parsed.error !== undefined) {' +
            'reject(new Error(String(parsed.error)));' +
            'return;' +
          '}' +
          'resolve(String(parsed.content));' +
        '},' +
        'function (reason) {' +
          'reject(new Error("The call of " + name + " failed: " + String(reason)));' +
        '}' +
      ');' +
    '});' +
  '}' +
  'const tools = new Proxy({}, {' +
    'get: function (target, name) {' +
      'if (typeof name !== "string" || name === "then") {' +
        'return undefined;' +
      '}' +
      'return function (input) {' +
        'return call(name, input);' +
      '};' +
    '},' +
    'has: function () {' +
      'return true;' +
    '}' +
  '});' +
  'function show(value) {' +
    'if (typeof value === "string") {' +
      'return value;' +
    '}' +
    'try {' +
      'const text = JSON.stringify(value, null, 2);' +
      'return text === undefined ? String(value) : text;' +
    '} catch (ignored) {' +
      'try {' +
        'return String(value);' +
      '} catch (again) {' +
        'return "[value]";' +
      '}' +
    '}' +
  '}' +
  'function text(value) {' +
    'return value === undefined ? "undefined" : show(value);' +
  '}' +
  'function describe(error) {' +
    'try {' +
      'if (error instanceof Error) {' +
        'return String(error.stack || error.name + ": " + error.message);' +
      '}' +
      'return String(error);' +
    '} catch (ignored) {' +
      'return "The script failed with an unknown error.";' +
    '}' +
  '}' +
  'function write(prefix) {' +
    'return function (...args) {' +
      'logs.push(prefix + args.map(text).join(" "));' +
    '};' +
  '}' +
  'globalThis.tools = tools;' +
  'globalThis.console = {' +
    'log: write(""),' +
    'info: write(""),' +
    'debug: write(""),' +
    'warn: write("[warn] "),' +
    'error: write("[error] ")' +
  '};' +
  // The program starts in a microtask of the context, the stack of the
  // host is gone by then.
  'return function run(main) {' +
    'Promise.resolve().then(function () {' +
      '(async function () {' +
        'try {' +
          'const value = await main();' +
          'const shown = value === undefined ? "" : show(value);' +
          'const printed = logs.join("\\n");' +
          'finish(true, shown ? (printed ? printed + "\\n" + shown : shown) : printed);' +
        '} catch (error) {' +
          'const printed = logs.join("\\n");' +
          'const failed = describe(error);' +
          'finish(false, printed ? printed + "\\n" + failed : failed);' +
        '}' +
      '})();' +
    '});' +
  '};' +
'})';

const pending = new Map();
let sequence = 0;

function bridge(name, input) {
  return new Promise(function (resolve, reject) {
    const id = ++sequence;
    pending.set(id, { resolve: resolve, reject: reject });
    process.send({ kind: 'call', id: id, name: name, input: input });
  });
}

function finish(ok, text) {
  const message = ok ? { kind: 'done', output: text } : { kind: 'error', message: text };
  process.send(message, function () {
    setImmediate(function () {
      process.exit(ok ? 0 : 1);
    });
  });
}

function describeHost(error) {
  if (error instanceof Error) {
    return String(error.stack || error.name + ': ' + error.message);
  }
  return String(error);
}

function start(code) {
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  let main;
  try {
    // The first line of the program stays the first line of script.js.
    main = new vm.Script("(async function(){'use strict';" + code + '\n})', { filename: 'script.js' }).runInContext(context);
  } catch (error) {
    finish(false, describeHost(error));
    return;
  }
  const logs = [];
  const run = vm.runInContext(SETUP, context)(bridge, logs, finish);
  run(main);
}

process.on('message', function (message) {
  if (message.kind === 'run') {
    start(String(message.code));
    return;
  }
  if (message.kind === 'reply') {
    const waiter = pending.get(message.id);
    if (!waiter) {
      return;
    }
    pending.delete(message.id);
    waiter.resolve(String(message.result));
  }
});

process.on('disconnect', function () {
  process.exit(0);
});
`;
