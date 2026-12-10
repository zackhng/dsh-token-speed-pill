# Token speed pill

A DeepSeek Harness (DSH) desktop plugin that shows a live tokens-per-second indicator in the
conversation composer's tool row, just left of the model selector.

- **While a reply streams:** the pill shows the current generation rate, with a short sparkline of the last 5 seconds.
- **Between steps:** brief pauses hold the last rate instead of flickering to zero.
- **At idle:** it shows the session's average speed.

Styled as a rounded chip in the Claude skin's accent colour. Supports English and Chinese.

## How the rate is measured

The rate is an estimate, not a provider measurement:

- Tokens are estimated from streamed text at about 4 characters per token.
- When a message carries exact provider usage (`outputTokens`) mid-stream, that value is used instead.

## Screenshot

![Speed pill in the composer tool row, streaming at 149 tok/s with its sparkline](docs/screenshots/speed-pill.png)

## Install

The plugin is a DSH bundle layer. It is declared in `package.json` and `cordis.patch.yml`
(`id: token-speed-pill`, `name: @local/token-speed-pill`).

1. Copy the folder into your DSH bundle/plugin location, or into a profile's `node_modules`, the same way
   other `@local/*` bundles are installed.
2. Restart DSH Desktop. The pill appears in the composer tool row.

## Files

| File | Purpose |
| --- | --- |
| `client.js` | The pill UI and rate logic (client module) |
| `index.js` | Host half; contributes nothing |
| `cordis.patch.yml` | Bundle patch that registers the plugin |
| `package.json` | Package metadata and DSH client/bundle settings |
| `locale/en.json`, `locale/zh.json` | Metadata strings |
| `icon.svg` | Plugin icon |

## Status

Written against DSH 0.2.2-rc.5. Not yet verified across other DSH versions.
