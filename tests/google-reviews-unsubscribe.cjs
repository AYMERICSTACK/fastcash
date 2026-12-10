const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const root = path.resolve(process.argv[2]);
const ts = require(path.join(root, "node_modules/typescript"));

const filename = path.join(
  root, "app/avis-desinscription/[token]/page.tsx"
);

const source = fs.readFileSync(filename, "utf8");

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX
  },
  fileName: filename
}).outputText;

const token = "a".repeat(64);
const otherToken = "b".repeat(64);

let invitations;
let optOuts;
let ready;
let failTransaction;
let reads;
let writes;

function reset() {
  invitations = [
    {
      orderId: "order-1",
      customerId: "customer-1",
      token,
      status: "SENT"
    },
    {
      orderId: "order-2",
      customerId: "customer-1",
      token: "c".repeat(64),
      status: "PENDING"
    },
    {
      orderId: "order-3",
      customerId: "customer-2",
      token: otherToken,
      status: "PENDING"
    }
  ];

  optOuts = new Set();
  ready = true;
  failTransaction = false;
  reads = 0;
  writes = 0;
}

const prisma = {
  reviewInvitation: {
    async findUnique({ where }) {
      reads++;
      return invitations.find(
        row => row.token === where.token
      ) || null;
    },

    updateMany({ where, data }) {
      return () => {
        let count = 0;

        for (const row of invitations) {
          if (
            row.customerId === where.customerId &&
            row.status === where.status
          ) {
            Object.assign(row, data);
            count++;
          }
        }

        writes++;
        return { count };
      };
    }
  },

  reviewOptOut: {
    async findUnique({ where }) {
      reads++;

      return optOuts.has(where.customerId)
        ? { customerId: where.customerId }
        : null;
    },

    upsert({ where }) {
      return () => {
        optOuts.add(where.customerId);
        writes++;
        return { customerId: where.customerId };
      };
    }
  },

  async $transaction(operations) {
    const oldRows = structuredClone(invitations);
    const oldOptOuts = new Set(optOuts);
    const oldWrites = writes;

    try {
      const results = [];

      for (let i = 0; i < operations.length; i++) {
        results.push(await operations[i]());

        if (failTransaction && i === 0) {
          throw new Error("SIMULATED_TRANSACTION_FAILURE");
        }
      }

      return results;
    } catch (error) {
      invitations = oldRows;
      optOuts = oldOptOuts;
      writes = oldWrites;
      throw error;
    }
  }
};

function jsx(type, props) {
  return { type, props: props || {} };
}

function redirect(url) {
  const error = new Error("SIMULATED_REDIRECT");
  error.url = url;
  throw error;
}

const modules = {
  "@/lib/prisma": { prisma },
  "@/lib/review-automation": {
    reviewModuleReady: () => ready
  },
  "next/navigation": { redirect },
  "react/jsx-runtime": {
    jsx,
    jsxs: jsx,
    Fragment: "fragment"
  }
};

const sandbox = {
  exports: {},
  require(name) {
    if (!Object.hasOwn(modules, name)) {
      throw new Error("IMPORT BLOCKED: " + name);
    }
    return modules[name];
  }
};

vm.runInNewContext(compiled, sandbox, {
  filename,
  timeout: 5000
});

const Page = sandbox.exports.default;

assert.equal(typeof Page, "function");

function findForm(node) {
  if (!node || typeof node !== "object") return null;

  if (Array.isArray(node)) {
    for (const child of node) {
      const result = findForm(child);
      if (result) return result;
    }
    return null;
  }

  if (node.type === "form") return node;

  return findForm(node.props?.children);
}

function text(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join(" ");
  if (!node || typeof node !== "object") return "";
  return text(node.props?.children);
}

async function render(value = token, done) {
  return Page({
    params: Promise.resolve({ token: value }),
    searchParams: Promise.resolve({ done })
  });
}

async function submit(form) {
  assert.ok(form);
  assert.equal(typeof form.props.action, "function");

  try {
    await form.props.action();
    return null;
  } catch (error) {
    if (error.message !== "SIMULATED_REDIRECT") throw error;
    return error.url;
  }
}

async function unsubscribe() {
  const form = findForm(await render());
  const url = await submit(form);

  assert.equal(url, `/avis-desinscription/${token}?done=1`);
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  reset();

  try {
    await fn();
    passed++;
    console.log("[PASS] " + name);
  } catch (error) {
    failed++;
    console.error("[FAIL] " + name);
    console.error(error.stack || error.message);
  }
}

async function main() {
  await test("GET does not unsubscribe", async () => {
    assert.ok(findForm(await render()));
    assert.equal(writes, 0);
    assert.equal(optOuts.size, 0);
  });

  await test("Invalid token blocked without DB access", async () => {
    const page = await render("invalid-token");
    assert.equal(findForm(page), null);
    assert.match(text(page), /Lien indisponible/);
    assert.equal(reads, 0);
    assert.equal(writes, 0);
  });

  await test("Unknown valid-format token blocked", async () => {
    const page = await render("f".repeat(64));
    assert.equal(findForm(page), null);
    assert.match(text(page), /Lien indisponible/);
    assert.equal(writes, 0);
  });

  await test("Forged done parameter has no effect", async () => {
    const page = await render(token, "1");
    assert.ok(findForm(page));
    assert.equal(optOuts.size, 0);
    assert.equal(writes, 0);
  });

  await test("Explicit confirmation records opt-out", async () => {
    await unsubscribe();
    assert.ok(optOuts.has("customer-1"));
  });

  await test("Pending invitations become SKIPPED", async () => {
    await unsubscribe();
    assert.equal(invitations[1].status, "SKIPPED");
  });

  await test("Sent history preserved", async () => {
    await unsubscribe();
    assert.equal(invitations[0].status, "SENT");
  });

  await test("Other customer unaffected", async () => {
    await unsubscribe();
    assert.equal(invitations[2].status, "PENDING");
    assert.equal(optOuts.has("customer-2"), false);
  });

  await test("Confirmation persists without URL flag", async () => {
    await unsubscribe();
    const page = await render();
    assert.equal(findForm(page), null);
    assert.match(text(page), /Votre demande/);
  });

  await test("Repeated submission is idempotent", async () => {
    const form = findForm(await render());
    await submit(form);
    await submit(form);
    assert.equal(optOuts.size, 1);
    assert.equal(invitations[1].status, "SKIPPED");
    assert.equal(invitations[2].status, "PENDING");
  });

  await test("Simulated transaction rollback", async () => {
    const form = findForm(await render());
    failTransaction = true;

    await assert.rejects(
      () => submit(form),
      /SIMULATED_TRANSACTION_FAILURE/
    );

    assert.equal(optOuts.size, 0);
    assert.equal(invitations[1].status, "PENDING");
    assert.equal(writes, 0);
  });

  await test("Disabled module blocks access and stale action", async () => {
    const form = findForm(await render());
    ready = false;
    reads = 0;

    assert.equal(findForm(await render()), null);
    assert.equal(await submit(form), null);
    assert.equal(reads, 0);
    assert.equal(writes, 0);
  });

  console.log("\n=== TEST SUMMARY ===");
  console.log("PASSED: " + passed);
  console.log("FAILED: " + failed);
  console.log("TOTAL:  " + (passed + failed));

  process.exitCode = failed ? 1 : 0;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});