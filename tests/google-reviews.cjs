const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const root = path.resolve(process.argv[2] || ".");
const ts = require(path.join(root, "node_modules", "typescript"));

const URL_GOOGLE =
  "https://search.google.com/local/writereview?placeid=ChIJn5dcMuxljEcR8Jknb-Yzvls";

const HOUR = 3600000;
const NOW = Date.now();

let passed = 0;
let failed = 0;

function fixture() {
  const env = {
    REVIEW_AUTOMATION_READY: "true",
    REVIEW_AUTOMATION_LIVE: "true",
    REVIEW_FROM_EMAIL: "Test <test@example.invalid>",
    RESEND_API_KEY: "fake-test-key",
    CRON_SECRET: "fake-cron-secret",
  };

  const settings = {
    id: "default",
    enabled: true,
    delayHours: 24,
    reviewUrl: URL_GOOGLE,
  };

  const order = {
    id: "order-test-1",
    customerId: "customer-test-1",
    status: "DELIVERED",
    customer: {
      email: "customer@example.invalid",
      firstName: "Test",
    },
    reviewCheckoutConsentAt: new Date(NOW),
    reviewCheckoutConsentVersion: 1,
    payment: {
      provider: "Stripe",
      status: "PAID",
      refundedAmount: 0,
    },
  };

  const invitations = new Map();
  const optOuts = new Set();
  const requests = [];

  const state = {
    failSend: false,
    databaseCalls: 0,
  };

  function matches(row, where) {
    return Object.entries(where || {}).every(([key, value]) => {
      if (value && typeof value === "object") {
        if ("lt" in value) {
          return row[key] != null && row[key] < value.lt;
        }
        if ("lte" in value) {
          return row[key] != null && row[key] <= value.lte;
        }
        throw new Error("Unsupported filter: " + key);
      }
      return row[key] === value;
    });
  }

  const prisma = {
    reviewAutomationSetting: {
      async findUnique() {
        state.databaseCalls++;
        return settings;
      },
    },

    order: {
      async findUnique({ where }) {
        state.databaseCalls++;
        return !state.orderDeleted && where.id === order.id ? order : null;
      },
    },

    reviewOptOut: {
      async findUnique({ where }) {
        state.databaseCalls++;
        return optOuts.has(where.customerId)
          ? { customerId: where.customerId }
          : null;
      },
    },

    reviewInvitation: {
      async upsert({ where, create, update }) {
        state.databaseCalls++;
        if (!invitations.has(where.orderId)) {
          invitations.set(where.orderId, {
            status: "PENDING",
            sentAt: null,
            claimedAt: null,
            ...create,
          });
        } else {
          Object.assign(invitations.get(where.orderId), update);
        }
        return invitations.get(where.orderId);
      },

      async findMany({ where, take }) {
        state.databaseCalls++;
        return [...invitations.values()]
          .filter(row => matches(row, where))
          .sort((a, b) => a.dueAt - b.dueAt)
          .slice(0, take)
          .map(row => ({ ...row }));
      },

      async updateMany({ where, data }) {
        state.databaseCalls++;
        let count = 0;
        for (const row of invitations.values()) {
          if (matches(row, where)) {
            Object.assign(row, data);
            count++;
          }
        }
        return { count };
      },

      async update({ where, data }) {
        state.databaseCalls++;
        const row = invitations.get(where.orderId);
        if (!row) throw new Error("Invitation missing");
        Object.assign(row, data);
        return row;
      },
    },
  };

  class FixedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [NOW]));
    }
    static now() {
      return NOW;
    }
  }

  const context = vm.createContext({
    console,
    URL,
    Date: FixedDate,
    Buffer,
    Request,
    Response,
    AbortSignal,
    process: { env },
    fetch: async (url, options) => {
      assert.equal(url, "https://api.resend.com/emails");

      const body = JSON.parse(options.body);
      assert.equal(body.to, "customer@example.invalid");

      requests.push({ url, options, body });

      if (state.failSend) {
        throw new Error("Simulated network failure");
      }

      return {
        ok: true,
        status: 200,
      };
    },
  });

  function load(relative, allowed) {
    const source = fs.readFileSync(
      path.join(root, relative), "utf8"
    );

    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;

    const module = { exports: {} };

    function restrictedRequire(name) {
      if (!Object.hasOwn(allowed, name)) {
        throw new Error("Blocked import: " + name);
      }
      return allowed[name];
    }

    const fn = vm.runInContext(
      "(function(require,module,exports){" + output + "\n})",
      context,
      { filename: relative, timeout: 5000 }
    );

    fn(restrictedRequire, module, module.exports);

    return module.exports;
  }

  const engine = load("lib/review-automation.ts", {
    "node:crypto": crypto,
    "@/lib/prisma": { prisma },
    "@/lib/transactional-emails": {
      googleReviewInvitationEmail: (name, url, unsubscribe) =>
        JSON.stringify({ name, url, unsubscribe }),
    },
  });

  const cron = load("app/api/cron/google-reviews/route.ts", {
    "node:crypto": crypto,
    "@/lib/review-automation": engine,
  });

  async function schedule(adminId = "admin-test-1") {
    await engine.scheduleReview(
      prisma, order.id, order.customerId, adminId
    );
  }

  function invitation() {
    return invitations.get(order.id);
  }

  async function makeDue() {
    await schedule();
    assert.ok(invitation(), "Invitation not created");
    invitation().dueAt = new Date(NOW - HOUR);
  }

  return {
    env, settings, order, invitations,
    optOuts, requests, state, engine, cron,
    schedule, invitation, makeDue,
  };
}

async function test(name, fn) {
  try {
    await fn(fixture());
    passed++;
    console.log("[PASS] " + name);
  } catch (error) {
    failed++;
    console.log("[FAIL] " + name);
    console.log("       " + error.message);
  }
}

async function main() {
  await test("Test mode: scheduling blocked", async f => {
    f.env.REVIEW_AUTOMATION_LIVE = "false";
    await f.schedule();
    assert.equal(f.invitations.size, 0);
    assert.equal(f.state.databaseCalls, 0);
  });

  await test("Test mode: sending blocked", async f => {
    await f.makeDue();
    f.env.REVIEW_AUTOMATION_LIVE = "false";
    const calls = f.state.databaseCalls;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.state.databaseCalls, calls);
    assert.equal(f.invitation().status, "PENDING");
  });

  await test("Module disabled: no scheduling", async f => {
    f.settings.enabled = false;
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Delivered order: invitation scheduled", async f => {
    await f.schedule();
    assert.equal(f.invitations.size, 1);
    assert.equal(f.invitation().status, "PENDING");
    assert.match(f.invitation().token, /^[a-f0-9]{64}$/);
  });

  await test("Undelivered order: no invitation", async f => {
    f.order.status = "SHIPPED";
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("24 hour delay respected", async f => {
    await f.schedule();
    assert.equal(
      f.invitation().dueAt.getTime(), NOW + 24 * HOUR
    );
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
  });

  await test("Duplicate scheduling prevented", async f => {
    await f.schedule();
    const token = f.invitation().token;
    await f.schedule();
    assert.equal(f.invitations.size, 1);
    assert.equal(f.invitation().token, token);
  });

  await test("Cancelled order blocked", async f => {
    f.order.status = "CANCELLED";
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Partial refund blocks scheduling", async f => {
    f.order.payment.refundedAmount = 10;
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Refund after scheduling blocks sending", async f => {
    await f.makeDue();
    f.order.payment.refundedAmount = 10;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Opt-out blocks scheduling", async f => {
    f.optOuts.add(f.order.customerId);
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Opt-out after scheduling blocks sending", async f => {
    await f.makeDue();
    f.optOuts.add(f.order.customerId);
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Invalid Google URL blocked", async f => {
    f.settings.reviewUrl = "https://example.invalid/";
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Simulated Resend acceptance", async f => {
    await f.makeDue();
    await f.engine.processReviewInvitations();

    assert.equal(f.requests.length, 1);
    assert.equal(f.invitation().status, "SENT");
    assert.ok(f.invitation().sentAt);

    const request = f.requests[0];

    assert.equal(
      request.body.reply_to, "info@fastcash-ge.com"
    );

    assert.equal(
      request.options.headers["Idempotency-Key"],
      "fastcash-review-" + f.invitation().token
    );

    assert.ok(request.body.html.includes(
      "/avis-desinscription/" + f.invitation().token
    ));
  });

  await test("Sent invitation is not sent again", async f => {
    await f.makeDue();
    await f.engine.processReviewInvitations();
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 1);
  });

  await test("Concurrent workers do not duplicate send", async f => {
    await f.makeDue();
    await Promise.all([
      f.engine.processReviewInvitations(),
      f.engine.processReviewInvitations(),
    ]);
    assert.equal(f.requests.length, 1);
  });

  await test("Network failure becomes UNKNOWN", async f => {
    await f.makeDue();
    f.state.failSend = true;
    await f.engine.processReviewInvitations();
    assert.equal(f.invitation().status, "UNKNOWN");
  });

  await test("UNKNOWN is never automatically retried", async f => {
    await f.makeDue();
    f.state.failSend = true;
    await f.engine.processReviewInvitations();
    f.state.failSend = false;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 1);
    assert.equal(f.invitation().status, "UNKNOWN");
  });

  await test("Stale SENDING becomes UNKNOWN", async f => {
    await f.makeDue();
    f.invitation().status = "SENDING";
    f.invitation().claimedAt = new Date(NOW - 2 * HOUR);
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "UNKNOWN");
  });

  await test("Cron without authorization rejected", async f => {
    const response = await f.cron.GET(
      new Request("https://example.invalid/cron")
    );
    assert.equal(response.status, 401);
    assert.equal(f.state.databaseCalls, 0);
  });

  await test("Cron with wrong secret rejected", async f => {
    const response = await f.cron.GET(
      new Request("https://example.invalid/cron", {
        headers: { authorization: "Bearer wrong-secret" },
      })
    );
    assert.equal(response.status, 401);
    assert.equal(f.state.databaseCalls, 0);
  });

  await test("Authorized cron processes simulated invitation", async f => {
    await f.makeDue();
    const response = await f.cron.GET(
      new Request("https://example.invalid/cron", {
        headers: {
          authorization: "Bearer " + f.env.CRON_SECRET,
        },
      })
    );
    assert.equal(response.status, 200);
    assert.equal(f.requests.length, 1);
    assert.equal(f.invitation().status, "SENT");
  });

  await test("Consent records authenticated admin ID", async f => {
    await f.schedule("admin-test-42");
    assert.equal(f.invitation().consentAdminId, "admin-test-42");
  });

  await test("Empty admin ID blocks scheduling", async f => {
    await f.schedule("");
    assert.equal(f.invitations.size, 0);
    assert.equal(f.state.databaseCalls, 0);
  });

  await test("Blank admin ID blocks scheduling", async f => {
    await f.schedule("   ");
    assert.equal(f.invitations.size, 0);
  });

  await test("Null admin ID blocks scheduling", async f => {
    await f.schedule(null);
    assert.equal(f.invitations.size, 0);
  });

  await test("Consent timestamp recorded by server", async f => {
    await f.schedule();
    assert.equal(f.invitation().consentAt.getTime(), NOW);
  });

  await test("Consent source and version recorded", async f => {
    await f.schedule();
    assert.equal(f.invitation().consentSource, "CHECKOUT");
    assert.equal(f.invitation().consentVersion, 1);
  });

  await test("Duplicate preserves original consent", async f => {
    await f.schedule("admin-original");
    const timestamp = f.invitation().consentAt.getTime();
    await f.schedule("admin-second");
    assert.equal(f.invitations.size, 1);
    assert.equal(f.invitation().consentAdminId, "admin-original");
    assert.equal(f.invitation().consentAt.getTime(), timestamp);
  });

  await test("Legacy invitation without consent blocked", async f => {
    await f.makeDue();
    delete f.invitation().consentAt;
    delete f.invitation().consentAdminId;
    delete f.invitation().consentSource;
    delete f.invitation().consentVersion;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Missing consent admin blocks sending", async f => {
    await f.makeDue();
    f.invitation().consentAdminId = null;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Invalid consent source blocks sending", async f => {
    await f.makeDue();
    f.invitation().consentSource = "UNKNOWN";
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Unsupported consent version blocks sending", async f => {
    await f.makeDue();
    f.invitation().consentVersion = 999;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Deleted order blocks sending", async f => {
    await f.makeDue();
    f.state.orderDeleted = true;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Checkout acceptance schedules invitation", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.order.reviewCheckoutConsentVersion = 1;
    await f.schedule();
    assert.equal(f.invitation().consentSource, "CHECKOUT");
  });

  await test("Checkout timestamp preserved", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.order.reviewCheckoutConsentVersion = 1;
    await f.schedule();
    assert.equal(f.invitation().consentAt.getTime(), NOW - HOUR);
  });

  await test("Checkout refusal blocks admin scheduling", async f => {
    f.order.reviewCheckoutConsentAt = null;
    f.order.reviewCheckoutConsentVersion = 1;
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Unsupported checkout version blocked", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW);
    f.order.reviewCheckoutConsentVersion = 999;
    await f.schedule();
    assert.equal(f.invitations.size, 0);
  });

  await test("Checkout acceptance allows simulated sending", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.order.reviewCheckoutConsentVersion = 1;
    await f.makeDue();
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 1);
    assert.equal(f.invitation().status, "SENT");
  });

  await test("Checkout refusal before sending blocks email", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.order.reviewCheckoutConsentVersion = 1;
    await f.makeDue();
    f.order.reviewCheckoutConsentAt = null;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Checkout source without order consent blocked", async f => {
    await f.makeDue();
    f.order.reviewCheckoutConsentAt = null;
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Checkout consent timestamp mismatch blocked", async f => {
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.order.reviewCheckoutConsentVersion = 1;
    await f.makeDue();
    f.order.reviewCheckoutConsentAt = new Date(NOW);
    await f.engine.processReviewInvitations();
    assert.equal(f.requests.length, 0);
    assert.equal(f.invitation().status, "SKIPPED");
  });

  await test("Notice mode disabled by default", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    await f.schedule(); assert.equal(f.invitations.size, 0);
  });

  await test("Notice mode schedules and sends", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; await f.makeDue(); assert.equal(f.invitation().consentSource, "CHECKOUT_NOTICE"); assert.equal(f.invitation().consentAdminId, null); await f.engine.processReviewInvitations(); assert.equal(f.requests.length, 1);
  });

  await test("Notice refusal blocks scheduling", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; f.order.reviewCheckoutConsentAt = null; await f.schedule(); assert.equal(f.invitations.size, 0);
  });

  await test("Notice mode pause blocks sending", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; await f.makeDue(); f.env.REVIEW_OPT_OUT_MODE_LIVE = "false"; await f.engine.processReviewInvitations(); assert.equal(f.requests.length, 0); assert.equal(f.invitation().status, "PENDING");
  });

  await test("Notice refusal after scheduling blocks sending", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; await f.makeDue(); f.order.reviewCheckoutConsentAt = null; await f.engine.processReviewInvitations(); assert.equal(f.requests.length, 0);
  });

  await test("Notice opt-out blocks sending", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; await f.makeDue(); f.optOuts.add(f.order.customerId); await f.engine.processReviewInvitations(); assert.equal(f.requests.length, 0);
  });

  await test("Notice placeholder blocked", async f => {
    f.order.reviewCheckoutConsentVersion = 2;
    f.order.reviewCheckoutConsentAt = new Date(NOW - HOUR);
    f.env.REVIEW_OPT_OUT_MODE_LIVE = "true"; f.order.customer.email = "fake@stripe.fastcash.local"; await f.schedule(); assert.equal(f.invitations.size, 0);
  });

  for (const status of ["failed", "pending", "disputed", "refunded"]) {
    await test("Payment blocked: " + status, async f => {
      f.order.payment.status = status; await f.schedule(); assert.equal(f.invitations.size, 0);
    });
    await test("Payment changed before send: " + status, async f => {
      await f.makeDue(); f.order.payment.status = status; await f.engine.processReviewInvitations(); assert.equal(f.requests.length, 0);
    });
  }
  await test("Missing checkout preference blocked", async f => {
    delete f.order.reviewCheckoutConsentAt; delete f.order.reviewCheckoutConsentVersion;
    await f.schedule(); assert.equal(f.invitations.size, 0);
  });
  await test("Stock conflict blocked", async f => {
    f.order.payment.providerData = { stockConflict: true }; await f.schedule(); assert.equal(f.invitations.size, 0);
  });
  await test("HeyLight blocked", async f => {
    f.order.payment.provider = "HeyLight"; await f.schedule(); assert.equal(f.invitations.size, 0);
  });
  console.log("\n=== TEST SUMMARY ===");
  console.log("PASSED: " + passed);
  console.log("FAILED: " + failed);
  console.log("TOTAL:  " + (passed + failed));

  process.exitCode = failed ? 1 : 0;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
