# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Author

**Yann Barraud** - Creator and maintainer

- GitHub: [@YannBrrd](https://github.com/YannBrrd)
- Repository: [github.com/YannBrrd/carto](https://github.com/YannBrrd/carto)

## Project Overview

Carto is a cross-platform Electron desktop application for interactive map editing. Users draw up to 5 polygonal zones on OpenStreetMap (or let an AI client do it through MCP), style the map (presets, a style editor or Maperitive-like rulesets), recolor individual features, and export SVG, PNG, JPEG or georeferenced PDF (GeoPDF) files, or the zones as KML. The map preview is WYSIWYG: it draws the same features, in the same order and style, as the SVG export.

**Tech Stack:** Electron 45 + React 18 + TypeScript + Leaflet (canvas renderer) + Overpass API + Vitest

## Build and Test Commands

```powershell
npm run dev          # Development with hot reload (auto-opens DevTools)
npm run build        # Build both main and renderer
npm run build:main   # Main process only (faster iteration)
npm run build:renderer  # Renderer only
npm start            # Run built application
npm run dist         # Create distributable packages
npm test             # Run the Vitest suite once (jsdom)
npm run test:watch   # Vitest in watch mode
```

Before pushing, run `npm test`, `npx tsc --noEmit -p tsconfig.json` (and `-p tsconfig.main.json` when the main process changed) and `npm run build`. `ci.yml` runs them on every pull request, and before a release (`build.yml`). The build is a production one except with `--watch` (`npm run dev`).

## Architecture

**Two-Process Model:**
- `src/main/` - Electron main process (Node.js context): window management, file I/O via IPC
- `src/renderer/` - React frontend (browser context): UI components, map interaction
- The window never leaves the app page: a link without target (the map attributions) would replace the app and lose the zones. `will-navigate` keeps the app page, opens https pages in the system browser and blocks the rest (`navigationAction`). Links opening a new window (`target="_blank"`) never open an app window: https pages go to the system browser (`setWindowOpenHandler`)

**Key Data Flow:**
1. User draws zones on the Leaflet map (`MapEditor.tsx`, `usePolygonDrawing`, `usePolygonEditing`)
2. Fetch OSM data via Overpass (`osmData.ts`, `buildOverpassQuery`) or load a local `.osm` file (`osmXmlParser.ts`)
3. Classify the data once into map features (`features.ts`, `collectFeatures`)
4. Draw them on the map (`osmOverlay.ts`, managed by `useOSMOverlay`) and in the SVG export (`svgGenerator.ts`)
5. Rasterize for PNG/JPEG/PDF (`useExport.ts`, encodings and size limit in `rasterExport.ts`), georeference the PDF (`geoPdf.ts`) and save via Electron IPC (`main.ts` handles the file dialogs); KML writes the zones only (`kml.ts`)

**Batch export** (`src/renderer/batch/`): every territory KML of a tree (`readTerritoryKml`) is put on a page (`planPage`: A4 then A3, zoom 15 at least, 300 dpi), drawn without a map at that zoom (`projectionAtZoom`), rendered per format (`batchRender.ts`, same encodings as the application) and written into a mirrored tree with a `rapport.csv` (`runBatch`, `reportCsv`). Files, data and rendering are injected, so the application (`BatchExportModal`), the command line and the tests run the same batch.
- Command line: `carto --batch --input <dir> --output <dir> [--profile] [--formats] [--osm <file.osm.pbf>] [--refresh] [--overwrite]` (`cliArgs.ts`); the main process (`batchMain.ts`) opens a hidden window with `?mode=batch-cli`, whose `index.tsx` runs `runCliBatch` instead of the app; logs go to stdout, exit code 0/1/2. Linux without display needs `xvfb-run` (Electron's headless ozone platform crashes). Wrappers in `scripts/cli` are packaged in `resources/cli`
- Profile (`batchProfile.ts`): the last batch of the application is saved in `userData/batch-profile.json`, the default of the command line
- Outputs are written to a `.part` file then renamed (`batchFiles.ts`): an interrupted batch leaves no partial file that a resumed batch would skip
- Data sources (`BatchRenderer.fetchData` gives the data and its `source`: `network`, `cache`, `file` or `commune`, the communes kept on disk, asked first; `rendererFor` picks the renderer): Overpass through a 30-day gzip disk cache in the main process (`overpassCache.ts`, `userData/overpass-cache`, purged at the start of a batch, `--refresh` skips it), or an OSM PBF extract (`--osm`). The batch pauses only after a download and never retries local data
- PBF extracts (`src/main/osm/`): `pbfFile.ts` decodes blocks (minimal protobuf reader, raw and zlib blobs, no dependency); `osmExtract.ts` (`buildOsmStore`) reads the file in four passes (multipolygons, nodes in the territory bounds, ways touching them, outside nodes of the kept ways) into typed arrays with shared tag sets and a grid index, and answers each territory as the Overpass query of its bounds would (`>;` included). The tag filter is `OSM_FILTER` (`osmData.ts`), the one the Overpass query is built from, sent by the renderer. The runner calls `prepare` with the bounds of the territories to export before the first one, and `close` at the end. Test PBF files are written by `src/main/osm/testing/pbfWriter.ts` (excluded from the build)

**Control by AI clients (MCP)** (`src/main/mcp/`): one MCP server, in the main process of the open application, whose tools act on the window the user sees (`tools.ts`, `registerCartoTools`: state, address search, view, zones, style, options, export). Opt-in: Fichier › Pilotage par IA (MCP) (preference `mcpEnabled`), or `--mcp-serve` for one session.
- HTTP (`httpServer.ts`): Streamable HTTP, stateless, `POST /mcp` and `GET /health` on `127.0.0.1:47821`; every request needs the bearer token, and requests with an `Origin` or another `Host` are refused (`httpGuard.ts`, DNS rebinding). Port and token in `userData/mcp.json` (`endpointFile.ts`), kept across sessions; Fichier › Régénérer le jeton MCP… renews it
- stdio: `carto --mcp` (`cliArgs.ts`) starts the same binary in Node mode (`ELECTRON_RUN_AS_NODE`, stdio inherited) running `stdioRelay.ts`: on Windows the Electron main process gets no stdin. The relay answers the connection and the tool list by itself (`createCartoServer`, `cartoServer.ts`, shared with the application), since assistants connect at their own start; at each tool call or resource read (`forwardToApp`) it finds `mcp.json` (`endpointCandidates`), starts the application with `--mcp-serve` when `/health` does not answer (`ensureServer`), and passes the call on. stdio and HTTP clients drive the same window
- Main → window: `mcp-command` `{id, name, args}` (`MCP_COMMANDS`, `protocol.ts`), answered by `mcp-result` (`rendererBridge.ts`: ids, timeouts, waits for `mcp-ready`, fails pending commands on reload). In the window, one listener (`mcpRegistry.ts`) and the handlers of the component that owns each state (`useMcpCommands`): `MapEditor` (map state, view, zones, map options, export), `App` (styles, offline mode). Replacing or clearing zones asks the user (`window.confirm`)
- Exports of AI clients: `handleExport(format, target)` writes through `mcp-save-output` into `Documents/Carto MCP` (preference `mcpOutputDir`), relative paths only, extension of the format, an existing file only with `overwrite` (`outputPolicy.ts`)
- Exports without the user's window (`exportTools.ts`): `carto_render_territory` (one territory, waits up to 50 s) and `carto_batch_export` (a KML folder, returns at once) run the batch of the command line in a hidden window, with the last batch profile (its style, or the saved preset `styleId` names: `presetStyle`, `presetStore.ts`), into the output folder; `carto_export_status` and `carto_export_cancel` follow them (`exportJobs.ts`, one job at a time). The hidden windows of the command line and of these jobs share `hiddenJobs.ts` (`batch-cli-job`, `-log`, `-progress`, `-done`, routed by sender); a territory job carries its zones instead of an input folder (`CliJob.territory`) and writes no report
- Recoloring and style (`tools.ts`): `carto_find_features` and `carto_recolor` work on the editable features of the loaded data (`findFeatures`, `featureQuery.ts`; overrides keep the zone of the feature), `carto_reset_colors`; `carto_get_style`, `carto_set_style` (a partial `RenderStyle`, `applyStylePatch`, `stylePatch.ts`: unknown fields, wrong types, colors and line styles refuse the whole patch) and `carto_save_style` act on the working style as the style editor does. Resources `carto://state` and `carto://style`
- Tunnel access (ChatGPT on the web), Fichier › Accès par tunnel (ChatGPT web)… (warning first, never saved: off at the next start): `POST /mcp/<token>` from any host, still without `Origin` (`tunnelPath`, `httpGuard.ts`); the configuration window then gives the tunnel elements
- Files and folders given by AI clients must be on a local or mapped drive (`isLocalAbsolutePath`): Windows sends the session credentials to the server of a network path
- On Windows the relay starts the application through PowerShell `Start-Process` (`appLauncher`): a direct child would inherit the client's stderr pipe (Electron leaves an inheritable handle) and keep it open while the application runs
- Fichier › Configuration MCP… (`mcp-config`, `McpConfigModal` in `MapEditor`) shows the client declarations element by element, each with its copy button (`mcpClientConfigItems`, `clientConfig.ts`, asked through the `mcp-config` IPC); the portable Windows build is named by `PORTABLE_EXECUTABLE_FILE`. Fichier › Dossier des exports IA… sets `mcpOutputDir`
- Window instances request the single instance lock: one started with `--mcp-serve` while the application is open quits, and the open one serves for the session (`second-instance`, `serveForSession`), with a new window if it has none (macOS), unless the user turned the control off; any other start still opens a window

**IPC Pattern:**
- Main process exposes `save-svg`, `save-png`, `save-jpeg`, `save-pdf-buffer`, `save-kml`, `save-kml-beside`, `open-osm-file`, `open-kml-file`, `read-osm-file` (the file of last time, at startup) and update handlers in `main.ts`, the `batch-*` handlers in `batchMain.ts`, and `mcp-result`, `mcp-ready`, `mcp-save-output`, `mcp-config` in `mcp/mcpMain.ts` (`window.electronAPI.batch`: relative paths with `/`, never outside the chosen folders)
- Preload script (`preload.ts`) creates the `window.electronAPI` bridge
- Renderer calls e.g. `window.electronAPI.saveSvg()` for file operations
- Window interface extended in `types.ts`
- Application menu (`appMenu.ts`, `buildMenuTemplate`): renderer commands go to the renderer (`menu-action`, `MENU_ACTIONS` in `menuActions.ts`, shared by both processes), which sends back what can be done and what is checked (`menu-state`, checked with `parseMenuState`) so the menu greys out the rest; `MapEditor`, `App` and `StyleSelector` handle their commands with `useMenuActions` and each sends its own part of the state with `useMenuState`, merged by the main process (`useAppMenu.ts`). Commands live in the menu, not in the panels: display options (POI, compass) and the offline mode are checkbox items, saving a style under a name and deleting it are in the Style menu; the panels keep the style list, address search, new zone, color editing and the export settings (all street names included: it changes the export only). Escape cancels the zone being drawn. Help, updates and about stay in the main process. Page reload and developer tools are in the menu in development only (a reload loses the zones). On macOS (`platform: 'darwin'`): application menu first (about, updates, services, hide, quit), a Fenêtre menu, the Aide menu has the help role and Cmd+? instead of F1
- Closing the window, or restarting for an update, asks first when zones are drawn (`closeGuard.ts`, from `hasZones` of the menu state): zones are saved nowhere
- Updates: macOS refuses to install unsigned ones, so `download-update` opens the release page there (`openedInBrowser`)
- A new network service must be added to `contentSecurityPolicy.ts` and to the `confidentialite` section of the help
- Help (`src/help/aide.html`, F1): one French HTML page shipped with the application, opened in its own window, no network. `help.test.ts` fails when a menu command or shortcut is not documented in it. Its `nouveautes` section lists the changes of each version (Aide › Nouveautés opens it, `openHelp(section)`): add the next version there with its changes. The update banner shows the notes of the GitHub release as plain text (`releaseNotesText`, `releaseNotes.ts`), so write them in the release

## Rendering Parity (WYSIWYG)

The map overlay and the SVG export must stay identical. Both renderers only consume shared modules; never classify features or compute a style inside one renderer only.

| Concern | Shared code |
|---------|-------------|
| Which ways and multipolygons are drawn, as what | `features.ts`: `classifyWay`, `collectFeatures` (cached per data set, never mutate its result) |
| Stacking order | `LANDUSE_DRAW_ORDER`, `NATURAL_DRAW_ORDER`, `BUILDING_DRAW_ORDER` (`features.ts`), `ROAD_DRAW_ORDER` (`roadWeights.ts`), `RAILWAY_DRAW_ORDER`, `WATERWAY_TYPES` (`styleResolvers.ts`) |
| Area fill and outline | `areaPaint` (`styleResolvers.ts`) |
| Road and railway widths | `getRoadWeight`, `getRailwayWeight` (`roadWeights.ts`), `scaleRoadWeight` (`styleResolvers.ts`) |
| Dashes | `getDashArray`, `getCasingDashArray`, `isCasingHidden` (`lineStyles.ts`) |
| Tunnels and underground ways | `isUnderground`, `resolveHighwayStyle`, `resolveWaterwayStyle`, `resolveRailwayStyle` (`styleResolvers.ts`) |
| Labels and fonts | `areaLabels` (`features.ts`), `resolveLabelStyle`, `resolveFontFamily` (`styleResolvers.ts`) |
| POI icons | `getPOIIcon` (`features.ts`) |
| House numbers (address nodes and numbered buildings) | `houseNumbers` (`features.ts`) |
| Zone outlines | `mergeZoneRings` (`zoneUtils.ts`) |

**Rules:**
- The export uses `scale = 2`: one preview pixel is 2 SVG units. Widths and dashes are computed in preview pixels and multiplied by the scale in the export.
- The overlay creates every layer with `getOverlayLayerStyle` (`overlayStyle.ts`), the same function the in-place restyle uses (`restyleOverlay`), so creation and restyle cannot diverge. Each layer carries the metadata the restyle needs (`OverlayLayer`: `wayId`, `wayCategory`, `styleType`, `roadWeight`, `railwayType`, `underground`, `waterwayWidth`, `isCasing`, `editCategory`).
- Line ends and joins follow Leaflet: round, flat ends on dashed lines.
- Color overrides are keyed by way id, or by minus the relation id for multipolygons. An override recolors the fill and derives the outline or casing (`resolveStrokeColor`).
- Only features with an `editCategory` (`editCategoryOf`) are interactive; a click on them stops propagation only when `onElementClick` returns `true`, so polygon drawing still gets the clicks.
- Styles are sanitized at every entry point with `sanitizeStyle` (`colors.ts`): ruleset conversion, saved preset migration and `generateSVG`. Colors become six-digit hex (`normalizeColor` reads hex, `rgb()`, `hsl()` and named colors), so nothing but colors reaches the SVG `<style>` block.
- The preview before export (`ExportPreviewModal`) shows the export SVG itself; the differences below are those of the working map.
- Known by-design differences: the preview has no road or area labels (the CARTO label tiles provide them; house numbers only in offline mode), building shadows exist only in the export, and the preview shows the exterior veil but not the grayscale filter.

## Key Files

| File | Purpose |
|------|---------|
| `src/renderer/App.tsx` | Root state, presets, saved font settings, ruleset changes, style modal coordination |
| `src/renderer/components/MapEditor.tsx` | Leaflet map, zones, exterior mask, export panel |
| `src/renderer/components/StyleModal.tsx` | Style editor with live preview (zones shown with the export look); number fields (`NumberField`) never write NaN, and only a click that started on the overlay cancels |
| `src/renderer/components/ColorEditToolbar.tsx` | Per-feature recoloring (click or polygon selection) |
| `src/renderer/components/RuleEditor/RuleEditor.tsx` | Advanced rule-based styling with Maperitive syntax; an import clears the selected rule. `PropertyEditor.tsx` keeps `line-width` and `font-size` numeric (or per zoom, `13:1;16:4`): the converter ignores a text |
| `src/renderer/components/AddressSearch.tsx` | Address search via Nominatim API |
| `src/renderer/hooks/useOSMOverlay.ts` | Overlay lifecycle: rebuild on new data, in-place restyles, one shared canvas renderer, POI pane |
| `src/renderer/hooks/useColorEditing.ts` | Click and polygon recoloring, based on `editableFeatures`; an override carries the id of the zone its feature is in (not the active zone) and goes with that zone |
| `src/renderer/hooks/useOfflineFile.ts` | Offline mode: toggle, file chosen or reloaded at startup from its saved path (`read-osm-file`, `osmFile.ts` in main), persistence (`offlineModeState.ts`) |
| `src/renderer/hooks/useExport.ts` | SVG/PNG/JPEG/PDF export, size limit; the data is cut to the exported bounds (the caches may give a much wider view); the canvas scale is lowered to the browser limits (`canvasLimits.ts`) and an image the canvas could not encode is refused, in the renderer and again in the main process (`dataUrl.ts`) |
| `src/renderer/utils/osmData.ts` | Overpass query (`buildOverpassQuery` from the tag filter `OSM_FILTER`, 30 s timeout), server fallback (`fetchFromOverpass`: 40 s client timeout, a `remark` answer counts as a failure), cache, offline data indexed by bounding box so a view only gets what it shows |
| `src/renderer/components/CartoKeyField.tsx` | CARTO API key field of the tools panel |
| `src/renderer/utils/features.ts` | Feature classification, draw orders, multipolygon areas, area labels, editable features, POI icons |
| `src/renderer/utils/osmOverlay.ts` | Map overlay (`createOSMOverlay`, `restyleOverlay`, `houseNumberIcon`) |
| `src/renderer/utils/overlayStyle.ts` | Leaflet path options of every overlay layer |
| `src/renderer/utils/svgGenerator.ts` | SVG export with Inkscape layers; `exportFrame`/`projectInFrame`: image size and projection, shared with the GeoPDF; `projectionAtZoom`: the frame of a map at a zoom, without a map (batch export) |
| `src/renderer/utils/geoPdf.ts` | PDF image placement and GeoPDF viewport (ISO 32000-2 measure dictionary, WGS 84) |
| `src/renderer/utils/basemap.ts` | CARTO tile URLs with the user's API key (`cartoTileUrl`) |
| `src/renderer/utils/kml.ts` | KML 2.2 export of the zones (counterclockwise closed rings, border color) |
| `src/renderer/utils/kmlReader.ts` | Territory KML → zones (`readTerritoryKml`, batch export and KML import of the editor): every polygon is a zone; a file with no polygon, more than `MAX_ZONES`, invalid coordinates, a degenerate polygon or holes is rejected as a whole, with a reason code and a French message |
| `src/renderer/components/ExportPreviewModal.tsx` | Preview before export (Affichage › Aperçu avant export…, `preview-export`): the SVG every map export is made from (`previewSvg`, `useExport.ts`), shown alone, fitted or at its own size |
| `src/renderer/components/CommunesModal.tsx` | Communes kept on disk (Fichier › Communes hors-ligne…, `local-communes`): suggestions of French communes while typing (`suggestCommunes`, `communeSearch.ts`, geo.api.gouv.fr: Nominatim forbids autocomplete; ids `c<INSEE>`), search by name or French postal code with Nominatim (`searchCommunes`), removal confirmed in the row (after `window.confirm` Electron on Windows leaves text fields without keyboard), download (several asked together run one after the other), date of the data, refresh, removal, and the age of the data that warns at startup (preference `communeMaxAgeDays`, 30 days, 0: never; banner of `MapEditor`, `outdatedCommunes`) |
| `src/renderer/utils/localCommunes.ts` | Data of those communes for the editor and the export: `initLocalCommunes` sets the source `fetchOSMData` asks before Overpass (`setLocalSource`); a view is answered when the downloaded bounds cover it (`covers`), each commune read from disk once per session, and the last view kept: a view inside it, not much smaller, gets the same data set, so the overlay is not rebuilt; `communeOf` (margin, size limit `MAX_AREA_DEG2`), `downloadCommune` (one Overpass query, 90 s; three rounds of the servers with waits, `downloadRetry`; a server more than 7 days behind is taken only when no other answers, `isFresh` of `fetchFromOverpass`) |
| `src/main/communeStore.ts` | Files of those communes (`userData/communes`: one gzip per commune and `index.json`, atomic writes), IPC `communes-list`, `-save`, `-read`, `-remove` in `main.ts`; `communeInfo.ts`: types shared by both processes and the check of what the window sends (the id names the file) |
| `src/renderer/components/BatchExportModal.tsx` | Batch export window: folders (remembered), formats, overwrite, progress, cancel, report, profile saved for the command line |
| `src/renderer/utils/rasterExport.ts` | SVG to canvas, PNG/JPEG/GeoPDF encodings and the size limit search (`bestUnderLimit`, `encodePngUnderLimit`), shared by `useExport` and the batch. The PNG search measures reductions of the full-scale image and draws the SVG again only at the scale kept: reductions are faster but soften small labels, so they are never saved |
| `src/renderer/batch/batchRunner.ts` | `runBatch` (skip done, one retry of the data after a pause, 2 s between downloads, cancel), `outputPath`, `reportCsv`, `summarizeBatch` |
| `src/renderer/batch/batchRender.ts` | Batch data (Overpass with disk cache and 90 s server timeout, or OSM PBF file: `rendererFor`, `createOsmFileRenderer`) and rendering of each format at the size of its page |
| `src/renderer/batch/cliBatch.ts` | Batch of the command line, in the hidden window |
| `src/renderer/batch/pagePlan.ts` | Page of a batch territory (`planPage`): first format of the list (A4 then A3) where the map is drawn at `minZoom` at least, best orientation, zoom capped at `maxZoom`, image filling the printable area at the resolution (`rasterScale`) |
| `src/renderer/batch/batchProfile.ts` | Batch profile (style, formats, export options, page settings): `defaultBatchProfile`, `serializeBatchProfile`, `parseBatchProfile` completes a partial JSON with the defaults, migrates the style and refuses a wrong value with the field name |
| `src/renderer/utils/styleResolvers.ts` | Concrete styles from a `RenderStyle`: area paint, railways, tunnels, labels, fonts |
| `src/renderer/utils/roadWeights.ts` | Road levels, widths and draw order |
| `src/renderer/utils/lineStyles.ts` | Line styles (`solid`, `dot`, `dash`, `dashlong`, `dashdot`, `dashdotdot`, `none`) |
| `src/renderer/utils/colors.ts` | Color normalization and style sanitization |
| `src/renderer/utils/geometry.ts` | Node map, multipolygon ring assembly, point in polygon, casing color derivation, zone outline simplification (`simplifyRingIndices`: Douglas-Peucker on a closed ring, a triangle at least; the editor runs it in screen pixels, 2 px at the current zoom; the last simplification can be undone while the zone is unchanged since, `usePolygonEditing`) |
| `src/renderer/utils/zoneUtils.ts` | Zone ids, context bounds, union of zones |
| `src/renderer/presets/defaultPresets.ts` | Built-in presets: Maps (Google Maps palette) and OpenStreetMap |
| `src/renderer/presets/migrateStyle.ts` | Brings saved custom presets up to date |
| `src/renderer/rules/defaultRules.ts` | Feature definitions and built-in rulesets (Maps, OpenStreetMap) |
| `src/renderer/rules/converter.ts` | Ruleset → `RenderStyle` (`rulesetToRenderStyle`) |
| `src/renderer/rules/evaluator.ts` | Rule condition evaluation engine |
| `src/renderer/rules/parser.ts` | Ruleset import/export (.mrules format): tabs or spaces as indentation, nested if/elseif/else chains, a file with no readable feature or rule is refused |
| `src/renderer/types.ts` | TypeScript interfaces (`RenderStyle`, `FeatureStyle`, `Zone`, overrides) |
| `src/main/main.ts` | Electron lifecycle, IPC handlers, app User-Agent for Overpass/Nominatim, external links in the system browser, help window |
| `src/main/appMenu.ts` | Application menu template from the renderer state (`buildMenuTemplate`) |
| `src/main/menuActions.ts` | Menu commands and state shared by both processes (`MENU_ACTIONS`, `MenuState`, `parseMenuState`) |
| `src/renderer/hooks/useAppMenu.ts` | Menu commands handled by a component (`useMenuActions`) and state sent to the menu (`useMenuState`) |
| `src/help/aide.html` | Help page (French) |
| `src/main/navigation.ts` | In-window navigation decision (`navigationAction`); https check in `externalLinks.ts` (`isExternalWebUrl`) |
| `src/main/contentSecurityPolicy.ts` | Servers the renderer may reach; tested against `OVERPASS_SERVERS` |
| `src/main/closeGuard.ts` | Confirmation before losing the zones (`confirmLosingZones`) |
| `src/main/apiUserAgent.ts` | User-Agent sent to Overpass and Nominatim (`IDENTIFIED_API_URLS`) |
| `src/main/batchMain.ts` | Batch IPC handlers, command line run (hidden window, logs, exit code) |
| `src/main/batchFiles.ts` | KML listing of a tree, atomic output writes, paths confined to their root (`resolveInside`) |
| `src/main/overpassCache.ts` | Disk cache of the batch Overpass answers (30 days, gzip, atomic writes, purge) |
| `src/main/osm/pbfFile.ts` | OSM PBF reading, block by block (`readPbfBlocks`, `decodePrimitiveBlock`) |
| `src/main/osm/osmExtract.ts` | Territory data from a PBF extract (`buildOsmStore`, `query`) |
| `src/main/mcp/mcpMain.ts` | MCP server in the application (`setupMcp`: start/stop, menu commands, IPC) and `carto --mcp` (`runMcpRelay`) |
| `src/main/mcp/tools.ts` | MCP tools (zod schemas, French errors), on an injected `invoke` |
| `src/main/mcp/stdioRelay.ts` | stdio relay of `carto --mcp`, Node mode, no Electron API |
| `src/main/mcp/exportTools.ts` | MCP exports without the window (territory, batch, status, cancel) |
| `src/renderer/presets/presetStore.ts` | Saved custom presets and font settings (localStorage), `presetStyle` (style of a preset as the application applies it) |
| `src/renderer/mcp/featureQuery.ts` | Recolorable features of the loaded data for AI clients (`findFeatures`) |
| `src/renderer/mcp/stylePatch.ts` | Partial style changes of AI clients, checked field by field (`applyStylePatch`) |
| `src/main/mcp/exportJobs.ts` | Jobs of those exports: progress, rows, wait, cancel, `describeJob` |
| `src/main/hiddenJobs.ts` | Hidden windows running batch jobs, for the command line and the AI clients |
| `src/renderer/mcp/zoneInput.ts` | Zones of an AI client (polygons, KML, bbox) checked as a territory KML; `describeZones` |
| `src/renderer/utils/nominatim.ts` | Place search (`searchPlaces`, one request per second), address field and MCP |
| `src/main/cliArgs.ts` | Command line parsing and usage (`parseCliArgs`, `CLI_USAGE`) |
| `src/main/preferencesStore.ts` | Preferences file (`get-preference`, `set-preference`): read once, kept in memory, writes one after the other through a temporary file; a file that is not JSON is kept as `.corrupt` |
| `src/main/companionFile.ts` | File written beside an exported file with the same name (`companionPath`, `writeCompanionFile`); write error messages in `fileErrors.ts` |

## Language Convention

**Dual Language Pattern:**
- **French**: User-facing UI text, status messages, error notifications (with accents)
- **English**: Code (variables, functions, comments), test names, git commits

```tsx
// French UI, English code
setStatusMessage("Impossible de récupérer les données OSM. Veuillez réessayer.");
```

## Features Overview

**Styling:**
- Presets: Maps (colors measured on Google Maps in October 2026) and OpenStreetMap (colors of OpenStreetMap Carto, the style of openstreetmap.org; the preset and the ruleset of that name agree, `defaultPresets.test.ts`); custom presets saved in localStorage
- `RenderStyle` per road level (motorway, primary, secondary, tertiary, residential, path, footway, cycleway): color, opacity, casing color (`strokeColor`), casing opacity (`casingOpacity`, defaults to the opacity; a border-only road has opacity 0), width scale, line style and casing line style
- Railways styled per type (`rail`, `lightRail`, `tram`, `subway`, `tunnel`)
- Roads in tunnels (`highwayTunnel`) and culverted waterways (`waterwayTunnel`) only override what they set
- Buildings: border on/off, optional border color, width scale, hidden border (`casingLineStyle: 'none'`), shadows (`buildingShadows`, export only, off in Maps)
- Natural and landuse areas are outlined only when their style has a `strokeColor`
- Label colors (`labels`); label font and sizes are user settings, saved when changed in the style editor and applied over presets and rulesets, except the font and weight a ruleset names (`rulesetToStyleWithFonts`), which are never saved

**Rule-Based Styling System:**
- Built-in rulesets: Maps, OpenStreetMap
- Draw commands (`draw : fill`...) are kept in `.mrules` files but ignored by the converter: rendering depends on properties only
- Color blends (`#849bbd black 20%`) accept any color `normalizeColor` reads
- Create custom rulesets with tag-based conditions
- Zoom-dependent values (converted at zoom 16)
- Import/export rulesets as `.mrules` files, drag & drop to import

**Map Integration:**
- Address search via Nominatim API
- CARTO Voyager tiles without labels under the overlay, CARTO label tiles above it (`cartoTileUrl`, `basemap.ts`)
- CARTO API key, required since September 2026 (free, carto.com/basemaps/apikey); without one the tiles carry an "API key required" watermark. The key the user saves in the tools panel (`CartoKeyField`, preference `cartoApiKey`) wins over the build's: `CARTO_API_KEY` environment variable at build time (GitHub secret in CI), else `CARTO_API_KEY` in the gitignored `.env` file at the repository root (`scripts/buildEnv.js`), injected by webpack (`__CARTO_API_KEY__`, `effectiveCartoKey`). Never commit a key. The field only asks for a key when there is none at all
- Overpass and Nominatim require an identifying User-Agent (Overpass answers 406 to browser-like ones): the main process sets `Carto/<version> (+repo URL)` on their requests, since the renderer cannot
- Communes kept on disk (see `localCommunes.ts`): measured on Sartrouville in December 2026, 24 s to download, 41 MB of JSON (4.9 MB on disk), then 20 to 140 ms per view. The batch export reads a territory they cover from them (`localCommuneData`, source `commune` in the report), before the cache and Overpass, in the application, the command line and the MCP exports; `--refresh` leaves them aside
- Offline mode with local `.osm` files (house numbers drawn on the overlay). The parsed file lives in memory and survives the toggle; at startup the file of last time is read again from its saved path (`useOfflineFile`), and forgotten with a message when it cannot be. The map leaves Overpass only while a file is loaded. A view gets only the elements it shows (ways and tagged nodes in the padded bounds, multipolygons complete), and the zoom 15 guard applies as online

**Export Formats:**
- SVG (vector, Inkscape layers, colored interior, veiled and optionally grayscale exterior)
- PNG and JPEG (raster, 2x resolution, optional size limit)
- PDF (document with auto-orientation), georeferenced: a viewport over the selected bounds maps its corners to WGS 84 (GPTS/LPTS). Inside the bounds the export is linear in latitude and longitude (`projectInFrame`), which is how GeoPDF readers interpolate; checked with GDAL
- KML of the zones (no map data), named "Zone n" after their position
- A KML file can be opened in the editor (menu Fichier › Ouvrir un KML…, `readTerritoryKml`): its polygons replace the zones after confirmation, with fresh ids so the overrides of the replaced zones go (`importedZoneState`); a rejected file changes nothing
- Batch export of a tree of territory KML files, from the application or the command line (see Architecture)
- Any map export can also write that KML beside the exported file, with the same name (`kmlAlongside` export option, `finishMapExport` in `useExport.ts`): no second dialog, an existing KML is replaced only after confirmation (`companionFile.ts`, `save-kml-beside`)

## Code Patterns

- Functional components with hooks only (no class components)
- Strict TypeScript mode enabled
- `RenderStyle` interface centralizes all styling options; optional fields keep older saved presets valid (`migrateStyle`)
- Props flow down from `App.tsx`, callbacks for child-to-parent communication
- Two TypeScript configs: `tsconfig.json` (renderer), `tsconfig.main.json` (main process)
- Test-driven: tests sit next to the code (`*.test.ts`, `*.test.tsx`), Vitest + jsdom + Testing Library; renderer parity is tested on both renderers

## Rule Engine

**Condition Operators:**
- `equals` - Exact tag match (e.g., `highway=residential`)
- `not_equals` - Tag not equal
- `exists` - Tag present (any value)
- `not_exists` - Tag not present
- `matches` - Regex pattern matching
- `one_of` - Tag matches one of multiple values
- `is_multi` - Numeric tag divisible by value (for streets classified by lanes, etc.)

**Property Types:**
- String values (e.g., colors as hex: `#FF0000`)
- Numeric values (zoom, opacity, width)
- ZoomDependentValue - Different values per zoom level with interpolation
- ColorValue - Base color with optional blend

**Ruleset Structure:**
```tsx
interface Ruleset {
  name: string;
  features: FeatureDefinition[];  // Feature conditions
  properties: MapProperties;      // Map background, fonts, building-shadows...
  rules: RenderRule[];            // Styling rules per feature
}
```

**Evaluator:**
- Matches OSM elements against feature conditions
- Evaluates conditional blocks (if/else)
- Applies rules with zoom interpolation
- Result: `EvaluatedStyle` with all computed properties

**Conversion to `RenderStyle` (`converter.ts`):**
- A rule for a road level wins over the rules of the roads drawn with its style (`highway_trunk` and links → their level, `highway_unclassified`/`living_street`/`service` → residential, `highway_track`/`bridleway` → path, `highway_pedestrian`/`steps` → footway), which win over a generic `highway`/`highway*` rule, whatever the order
- Same precedence for waterways (`waterway_drain`/`ditch` → canal, `waterway_brook` → stream, `waterway*` generic) and buildings (`building*` generic vs `building_<type>`)
- Lines: `line-width` → width scale, `line-style` → dashes, `border-color` → casing, `border-style` → casing dashes, `border-opacity` → casing opacity; a `transparent` line with a border color keeps only its casing
- Areas: `fill-color`, `fill-opacity`, `line-color` → outline unless `line-style: none`; buildings: `line-width` scales the border, `line-style: none` or `line-width: 0` hides it
- `highway_tunnel`, `waterway_tunnel`, `railway_tunnel` rules style underground ways
- Map properties: `map-background-color`, `border-color`, `border-width`, `text-halo-color`, `font-family` (first supported font of the list), `font-weight` (keyword or number), `building-shadows`

## Adding New Map Features

**Option 1: Simple Styling (UI-based)**
1. Write the tests first, for both renderers (`osmOverlay.test.ts`, `svgGenerator.test.ts`)
2. Extend `RenderStyle` in `types.ts` (optional field, with a migration in `migrateStyle.ts` if older presets need a value)
3. Classify the feature in `features.ts` and resolve its style in `styleResolvers.ts` (shared by both renderers)
4. Draw it in `svgGenerator.ts` and `osmOverlay.ts`, and restyle it in `overlayStyle.ts`
5. Add UI controls in `StyleModal.tsx`, and map ruleset rules in `converter.ts`

**Option 2: Advanced Rules (Rule Editor)**
1. Add new feature definitions to `COMMON_FEATURES` in `defaultRules.ts`
2. Create new builtin ruleset in `getBuiltInRulesets()`
3. Rule engine automatically evaluates conditions and applies styles
4. Users can edit, import, and export rules via RuleEditor component
5. A rule only changes the map if `converter.ts` maps it to a `RenderStyle` field

## Debugging

- DevTools opens automatically in dev mode
- Network tab: Check Overpass API calls (timeouts, 406, 429 and 504 happen; the app tries the other servers on any failure)
- Console: Coordinate transformation errors in `svgGenerator.ts`
- Use `map.getBounds()` in DevTools to verify selection bounds

## Map Coordinate System

- Leaflet uses `L.LatLngBounds` for geographic bounds
- SVG generator converts lat/lng to pixel coordinates using linear interpolation, at scale 2
- Selection bounds passed: `MapEditor` → `osmData.ts` → `svgGenerator.ts`
- Coordinate transformation uses `map.latLngToContainerPoint()` for accurate sizing

## OSM Data Processing

- Overpass fetches ways (`highway`, `building`, `natural`, `waterway`, `landuse`, `leisure`, `railway`), multipolygon relations of buildings and of the areas the map draws (`AREA_TAGS`), POI nodes and house numbers; `>;` adds member ways and nodes
- `collectFeatures` builds the node map, classifies tagged ways, assembles multipolygon rings from member ways (`assembleRings`, incomplete rings dropped) and groups everything by feature and style
- A way is drawn once, as the first of: building, road, railway, waterway line, water area, natural area, landuse, park; planned, disused and platform ways are not drawn, nor the grounds of amenities
- Generated SVG uses Inkscape-compatible layers (`inkscape:groupmode="layer"`)
