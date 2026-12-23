# Ninerouter

9router as a model provider kind: its live catalog from `GET /v1/models`, its key read from a file on the server.

## Why it is shaped like this

Same shape as Pi Roam's own provider kinds (`pi.providers.compatible`, `pi-endpoints`) and as 9router's `connect`
adapters: one provider entry — address, one API dialect, a model list — plus a **cached** catalog.

- The catalog lives in the thing's value (`ninerouter.catalog`), 1039 models, fetched at first boot and then when due
  (`fetchedAt + 4 h`; a failure retried after 15 min). A gateway that answers nothing at boot still lists what it
  listed last, so a session's model selection never breaks.
- A failed fetch keeps the last good catalog: nothing is ever emptied.
- The key is a file on the server, read per request; it is never in this repository.

## Missing, on purpose

Address and key are constants here instead of a make form with the key in Secrets (`piAiFlow`), because only people
may make a credential provider and this plugin seeds its one gateway. `pi-endpoints` is the plugin that does it the
full way.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
