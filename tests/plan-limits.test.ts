import assert from "node:assert/strict";
import { test } from "node:test";
import { limitsOf, limitsText } from "../lib/plan-limits.ts";

const P = "anthropic-ratelimit-unified-";
const now = new Date("2026-12-21T12:00:00Z");
const sec = (iso: string) => String(Date.parse(iso) / 1000);

test("weekly only, reset days away: weekday and time", () => {
	const t = limitsText({ [`${P}7d-utilization`]: "0.26", [`${P}7d-reset`]: sec("2026-12-25T14:00:00Z"), [`${P}status`]: "allowed" }, now);
	assert.match(t ?? "", /^week 26% · resets \w{3} \d\d:\d\d$/);
});

test("both windows: the representative claim picks the reset; under a day shows the time only", () => {
	const t = limitsText(
		{
			[`${P}5h-utilization`]: "0.4",
			[`${P}5h-reset`]: sec("2026-12-21T15:00:00Z"),
			[`${P}7d-utilization`]: "0.26",
			[`${P}7d-reset`]: sec("2026-12-25T14:00:00Z"),
			[`${P}representative-claim`]: "five_hour",
		},
		now,
	);
	assert.match(t ?? "", /^5h 40% · week 26% · resets \d\d:\d\d$/);
});

test("a status other than allowed is shown", () => {
	assert.match(limitsText({ [`${P}7d-utilization`]: "1", [`${P}status`]: "rejected" }, now) ?? "", /week 100% · rejected$/);
});

test("no window: nothing to show; other headers are dropped", () => {
	assert.equal(limitsText(limitsOf({ "content-type": "x", [`${P}status`]: "allowed" }), now), null);
});
