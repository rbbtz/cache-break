# Cache Break

**One clock at the top of a prompt made this support chat cost nine times as much to read. This finds the line that did it.**

**[Open the live demo](https://rbbtz.github.io/cache-break/)**

![Layers of rock, one for each AI call, split by a fault line where the saved prompt stopped matching](docs/screenshot.png)

The log is invented. The prices and rules are real.

---

## The problem

AI providers charge far less to read text they have already seen. That saving works only while the start of the prompt stays the same. One changed character near the top and everything after it is paid for again.

Nothing fails when this happens. The answers are the same and the bill is higher. [Datadog has written about tracing this kind of miss](https://www.datadoghq.com/blog/prompt-cache-investigation-ccm-agent-observability/).

## Who it is for

**Primary user:** the engineer or product manager who owns the cost of an AI feature.

**Job to be done:** when our AI bill climbs, show me what broke the saving, what it costs and what to change first.

## What it finds

| Cause | Repair |
|---|---|
| A clock, date or ID near the top | Move it to the newest message |
| Tools sent in a different order | Sort them by name |
| Fields inside a tool written in a different order | Write them the same way each time |
| Nothing marked to be saved | Add `cache_control` to the last fixed block |
| Long gaps between calls | Ask for the one-hour copy |
| Rewritten history, changed instructions, switched models | Named, so a person can decide |

## How it works

It splits each request into the order the provider reads it: tools, then instructions, then messages. It compares each call with the ones before it and finds the first character that differs.

Then it replays the whole log with each repair in place and prices the result. The savings are calculated, not a rule of thumb. Repairs are listed in the order that saves the most.

In the sample, the support chat costs about $954 a month at 100,000 calls. With the clock moved it would cost about $105.

## Stop it coming back

```
node bin/cache-break.js calls.jsonl --fail-under 60
```

This exits with an error when any app reads less than 60 percent of its prompt from the cache. Put it in the release checks.

## Why it looks this way

Each call is a layer of rock laid on the last. Where the text matched, the layer is pale. Where it broke, there is a fault line, and everything to the right of it is solid color, which is what you paid for again.

The colors come from one set in _A Dictionary of Color Combinations_, which Sanzo Wada began in the 1930s. Every project of mine uses the same set.

## Limits

- Prices and rules come from [Anthropic's prompt caching page](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), read December 24, 2026. For other providers, trust the cause more than the dollar figure.
- Token counts are estimates unless the log includes usage.
- Costs cover input only, before any discount.
- Moving a clock can change how a model answers. Test the repair before shipping it.

## How I would measure it

These are proposed measures. The project has not been tested with users yet.

- **Outcome:** input cost per conversation
- **Leading signal:** share of the prompt read from the cache, by app
- **Guardrail:** answer quality after a repair

## Run it

Download the folder and open `index.html`. There is nothing to install. Run the tests with Node 20 or later:

```
npm test
```

## About

I'm [Rob Betz](https://github.com/rbbtz), a product manager in Brooklyn. This is an independent project and is not connected to any AI provider.

MIT License.
