import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import qualities from "../../../data/config/qualities.json" with { type: "json" };
import statsConfig from "../../../data/config/stats.json" with { type: "json" };
import { computeTotals, resolvePieceItem } from "../../shared/domain/stats";
import { compare } from "../../shared/domain/compare";
import { listProfiles, resolveProfile } from "../../shared/domain/stat-profiles";
import { SETTINGS_SCHEMA } from "../../shared/settings/schema";
import { addCharacterIssueUrl, isAllowedRealm, isCharacterId, parseArmoryUrl } from "../../shared/armory-url";
import { placeTooltip } from "../tooltip-place";
import { buildTooltip, statLabel, type TooltipModel } from "../../shared/domain/tooltip-model";
import { CANONICAL_SLOTS, type CharacterDetail, type CharacterSummary, type GearMap, type ItemDef, type ItemSet, type ItemSource, type SlotId, type StatProfile, type UpgradeEntry, type UpgradeList } from "../../shared/types";
import { assetUrl } from "../asset";
import { fallbackIcon } from "../icon-fallback";
import { loadCharacterFile, loadCharacterIndex, loadItems, loadSets, toDetail, type CharacterFile } from "../static-data";
import {
  defaultSettings,
  exportLocalData,
  importLocalData,
  loadCharacterLocal,
  loadLastCharacterId,
  loadSettings,
  resetLocalData,
  saveCharacterLocal,
  saveLastCharacterId,
  saveSettings,
  storageBanner,
  type CharacterLocal,
} from "../local-store";
import { Paperdoll } from "../views/Paperdoll";
import { TooltipView } from "../views/Tooltip";
import { SourceDetail } from "../views/SourceDetail";
import { displayPlace } from "../../shared/item-sources";
import { matchesPrioritySearch } from "../../shared/priority-search";

interface SchemaEntry { key: string; type: string; label: string; section: string; scope?: string; options?: { value: string; label: string }[]; min?: number; max?: number }

const SCHEMA: SchemaEntry[] = SETTINGS_SCHEMA
  .filter((entry) => entry.scope === "user" || entry.scope === "character")
  .filter((entry) => !["defaultCharacterId", "dataSourceMode", "autoRefreshOnOpen"].includes(entry.key))
  .map((entry) => ({ key: entry.key, type: entry.type, label: entry.label, section: entry.section, scope: entry.scope, options: entry.options, min: entry.min, max: entry.max }));

function characterIdFromHash(hash: string): string {
  const match = hash.match(/^#\/(?:c|characters|settings)\/([^/?#]+)$/i);
  const id = match?.[1] ?? "";
  return isCharacterId(id) ? id : "";
}

function invalidCharacterHash(hash: string): boolean {
  return /^#\/(?:c|characters|settings)\//i.test(hash) && !characterIdFromHash(hash);
}

const SWATCHES = ["#c8a24a", "#4aa3ff", "#c77dff", "#1eff00", "#ff8000", "#f3ead7"];

function findCachedItem(query: string, items: Record<string, ItemDef>): ItemDef | null {
  const trimmed = query.trim();
  const idMatch = trimmed.match(/(?:item[=/]|items\/)(\d+)/i) ?? trimmed.match(/^(\d+)$/);
  if (idMatch) return items[idMatch[1]!] ?? Object.values(items).find((item) => item.id === Number(idMatch[1])) ?? null;
  const needle = trimmed.toLowerCase();
  if (!needle) return null;
  return Object.values(items).find((item) => item.name.toLowerCase() === needle)
    ?? Object.values(items).find((item) => item.name.toLowerCase().includes(needle))
    ?? null;
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [detail, setDetail] = useState<CharacterDetail | null>(null);
  const [items, setItems] = useState<Record<string, ItemDef>>({});
  const [sets, setSets] = useState<ItemSet[]>([]);
  const [upgrades, setUpgrades] = useState<UpgradeList | null>(null);
  const [upgradeItems, setUpgradeItems] = useState<Record<string, ItemDef>>({});
  const [settings, setSettings] = useState<Record<string, string | number | boolean>>(defaultSettings());
  const [charSettings, setCharSettings] = useState<{ revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string }>({ revision: 1, statProfileId: null, weightOverrides: {}, comparisonPreference: "auto" });
  const [profiles] = useState<StatProfile[]>(() => listProfiles());
  const [tab, setTab] = useState<"character" | "upgrades">("character");
  const [view, setView] = useState<"armory" | "settings">("armory");
  const [tooltip, setTooltip] = useState<TooltipModel | null>(null);
  const [tooltipSources, setTooltipSources] = useState<ItemSource[]>([]);
  const [tipPos, setTipPos] = useState({ x: 0, y: 0 });
  const [mobile, setMobile] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [storageNote, setStorageNote] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [wowheadReady, setWowheadReady] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef(0);
  const restoringFocus = useRef<HTMLElement | null>(null);
  const openedAt = useRef(0);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const anchorRect = useRef<DOMRect | null>(null);
  const viewRef = useRef(view);
  const charRevisionRef = useRef(1);
  const selectedRef = useRef(selected);
  const loadedCharacterRef = useRef("");
  const charactersRef = useRef(characters);
  const filesRef = useRef<Record<string, CharacterFile>>({});
  const itemsRef = useRef(items);
  const openSeq = useRef(0);
  viewRef.current = view;
  charactersRef.current = characters;
  itemsRef.current = items;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    setBooting(false);
    void loadHome().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "The armory could not be loaded.");
    }).finally(() => setStorageNote(storageBanner()));
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeTooltip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (settings.tooltipProvider !== "wowhead") {
      setWowheadReady(false);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://wow.zamimg.com/js/tooltips.js";
    script.async = true;
    script.onload = () => setWowheadReady(true);
    script.onerror = () => {
      setWowheadReady(false);
      setMessage("Wowhead tooltips failed to load. Using local tooltips.");
    };
    document.body.appendChild(script);
    return () => { script.remove(); setWowheadReady(false); };
  }, [settings.tooltipProvider]);

  useEffect(() => {
    const syncViewFromHash = () => {
      const hash = window.location.hash;
      if (hash.startsWith("#/settings")) setView("settings");
      else setView("armory");
      const id = characterIdFromHash(hash);
      if (invalidCharacterHash(hash) || (id && id !== selectedRef.current && !charactersRef.current.some((character) => character.id === id))) {
        void fallbackCharacter();
        return;
      }
      if (id && id !== selectedRef.current) {
        void openCharacter(id, "replace").catch(() => {
          void fallbackCharacter();
        });
      }
    };
    syncViewFromHash();
    window.addEventListener("popstate", syncViewFromHash);
    window.addEventListener("hashchange", syncViewFromHash);
    return () => {
      window.removeEventListener("popstate", syncViewFromHash);
      window.removeEventListener("hashchange", syncViewFromHash);
    };
  }, []);

  function go(next: "armory" | "settings") {
    setView(next);
    const hash = next === "armory" ? (selected ? `#/c/${selected}` : "") : (selected ? `#/settings/${selected}` : "#/settings");
    const url = `${window.location.pathname}${window.location.search}${hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (current !== url) history.pushState({ view: next }, "", url);
  }

  function writeCharacterHash(id: string, historyMode: "replace" | "push") {
    const hash = window.location.hash;
    const onSettings = viewRef.current === "settings" || hash.startsWith("#/settings");
    const next = onSettings ? `#/settings/${id}` : `#/c/${id}`;
    if (hash === next) return;
    const url = `${window.location.pathname}${window.location.search}${next}`;
    if (historyMode === "push") history.pushState({ view: onSettings ? "settings" : "armory" }, "", url);
    else history.replaceState({ view: onSettings ? "settings" : "armory" }, "", url);
  }

  function applyLocalNames(list: CharacterSummary[]): CharacterSummary[] {
    return list.map((character) => {
      const local = loadCharacterLocal(character.id);
      return local.displayName ? { ...character, displayName: local.displayName } : character;
    });
  }

  function publishedName(id: string): string {
    return filesRef.current[id]?.displayName ?? charactersRef.current.find((character) => character.id === id)?.displayName ?? id;
  }

  async function loadHome(selectId?: string) {
    const [index, itemMap] = await Promise.all([loadCharacterIndex(), loadItems()]);
    filesRef.current = {};
    setItems(itemMap);
    setUpgradeItems(itemMap);
    setSets(loadSets());
    setSettings(loadSettings());
    const named = applyLocalNames(index);
    setCharacters(named);
    charactersRef.current = named;
    const hashId = characterIdFromHash(window.location.hash);
    const stored = loadLastCharacterId();
    const known = (id: string) => named.some((character) => character.id === id);
    const smooth = named.find((character) => character.id === "us-smooth-pain" || character.displayName === "Smooth Pain")?.id ?? "";
    const preferred = (selectId && known(selectId) ? selectId : "") || (known(hashId) ? hashId : "") || (known(stored) ? stored : "") || smooth || named[0]?.id || "";
    if (preferred) {
      writeCharacterHash(preferred, "replace");
      await openCharacter(preferred, "replace");
    }
  }

  async function fallbackCharacter() {
    const known = charactersRef.current;
    const stored = loadLastCharacterId();
    const smooth = known.find((character) => character.id === "us-smooth-pain" || character.displayName === "Smooth Pain")?.id ?? "";
    const preferred = (known.some((character) => character.id === selectedRef.current) ? selectedRef.current : "")
      || (known.some((character) => character.id === stored) ? stored : "")
      || smooth
      || known[0]?.id
      || "";
    setMessage(null);
    if (preferred) {
      writeCharacterHash(preferred, "replace");
      await openCharacter(preferred, "replace");
    }
  }

  function applyCharacterSettings(id: string) {
    const local = loadCharacterLocal(id);
    const revision = charRevisionRef.current + 1;
    charRevisionRef.current = revision;
    setCharSettings({
      revision,
      statProfileId: local.statProfileId,
      weightOverrides: local.weightOverrides ?? {},
      comparisonPreference: local.comparisonPreference ?? "auto",
    });
    loadedCharacterRef.current = id;
  }

  async function openCharacter(id: string, historyMode: "replace" | "push" = "replace") {
    const seq = ++openSeq.current;
    selectedRef.current = id;
    writeCharacterHash(id, historyMode);
    if (loadedCharacterRef.current !== id) applyCharacterSettings(id);
    const file = filesRef.current[id] ?? await loadCharacterFile(id);
    filesRef.current[id] = file;
    if (seq !== openSeq.current) return;
    const hashId = characterIdFromHash(window.location.hash);
    if (hashId && hashId !== id) return;
    const local = loadCharacterLocal(id);
    const displayName = local.displayName || file.displayName;
    const gear = local.gear ?? file.gear;
    const list = local.upgrades ?? file.upgrades;
    setSelected(id);
    setDetail(toDetail(file, displayName, gear));
    setUpgrades(list);
    setCharacters((current) => current.map((character) => character.id === id ? { ...character, displayName } : character));
    const remembered = saveLastCharacterId(id);
    if (!remembered.ok) setMessage(remembered.message ?? "This change was not saved.");
    setStorageNote(storageBanner());
    writeCharacterHash(id, "replace");
  }

  const profile = useMemo(() => {
    const source = profiles.length ? profiles : listProfiles();
    if (!detail) return resolveProfile("generic", "generic", null, null, source);
    return resolveProfile(detail.classId, detail.specId, charSettings.weightOverrides, charSettings.statProfileId, source);
  }, [detail, charSettings, profiles]);

  function persistCharacter(id: string, patch: Partial<CharacterLocal>) {
    const next = { ...loadCharacterLocal(id), ...patch };
    const saved = saveCharacterLocal(id, next);
    if (!saved.ok) {
      setMessage(saved.message ?? "This change was not saved.");
      setStorageNote(storageBanner());
      return null;
    }
    setStorageNote(storageBanner());
    return next;
  }

  function saveWeights(characterId: string, weightOverrides: Record<string, number>) {
    if (!characterId || characterId !== selectedRef.current) return;
    if (!persistCharacter(characterId, { weightOverrides })) {
      applyCharacterSettings(characterId);
      return;
    }
    const revision = charRevisionRef.current + 1;
    charRevisionRef.current = revision;
    setCharSettings((current) => ({ ...current, revision, weightOverrides }));
  }

  const totals = useMemo(() => {
    if (!detail) return null;
    return computeTotals(detail.gear, items, sets, { includeSets: true, includeEnchants: false });
  }, [detail, items, sets]);

  function dismissTooltip() {
    setTooltip(null);
    setTooltipSources([]);
    setPinned(false);
  }

  function closeTooltip() {
    dismissTooltip();
    restoringFocus.current = triggerRef.current;
    triggerRef.current?.focus();
    restoringFocus.current = null;
    if (mobile) window.scrollTo(0, scrollRef.current);
  }

  function scheduleClose() {
    if (pinned || mobile || settings.tooltipTrigger === "click") return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => { setTooltip(null); setTooltipSources([]); }, 180);
  }

  function showTooltip(model: TooltipModel, anchor: HTMLElement) {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    triggerRef.current = anchor;
    scrollRef.current = window.scrollY;
    openedAt.current = Date.now();
    anchorRect.current = anchor.getBoundingClientRect();
    setTipPos({ x: 8, y: 8 });
    setTooltip(model);
  }

  function slotModel(slot: SlotId): TooltipModel | null {
    if (!detail) return null;
    const equipped = detail.gear[slot];
    if (!equipped) return { title: slot, quality: 1, color: "#fff", lines: [{ text: "Empty", tone: "muted" }] };
    const item = resolvePieceItem(equipped, items);
    if (!item) return null;
    const model = buildTooltip(item, equipped, detail.gear, items, sets, { showSellPrice: Boolean(settings.showSellPrice), characterLevel: detail.level });
    if (equipped.instanceOverrides?.effects) {
      model.lines = model.lines.filter((line) => line.tone !== "effect" || !line.text.startsWith("Use:"));
      for (const effect of equipped.instanceOverrides.effects) model.lines.push({ text: effect.text.startsWith("Use:") ? effect.text : `Use: ${effect.text}`, tone: "effect" });
    }
    return model;
  }

  function openSlot(slot: SlotId, anchor: HTMLElement) {
    if (restoringFocus.current === anchor) {
      restoringFocus.current = null;
      return;
    }
    restoringFocus.current = null;
    const model = slotModel(slot);
    if (model) {
      setTooltipSources([]);
      showTooltip(model, anchor);
    }
  }

  function hoverSlot(slot: SlotId, anchor: HTMLElement) {
    if (mobile || settings.tooltipTrigger === "click") return;
    if (settings.tooltipProvider === "wowhead" && wowheadReady) return;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => openSlot(slot, anchor), 180);
  }

  function openUpgrade(itemId: number, entryId: string, anchor: HTMLElement) {
    if (restoringFocus.current === anchor) {
      restoringFocus.current = null;
      return;
    }
    restoringFocus.current = null;
    if (!detail || !upgrades) return;
    const item = upgradeItems[String(itemId)] ?? items[String(itemId)];
    if (!item) return;
    const entry = upgrades.entries.find((row) => row.id === entryId);
    const comparison = settings.showStatDeltas === false ? null : compare(item, {
      gear: detail.gear,
      items: { ...items, ...upgradeItems },
      sets,
      weights: profile.weights,
      classId: detail.classId,
      level: detail.level,
      faction: detail.character.faction,
      options: { includeSets: Boolean(settings.includeSetBonuses), includeEnchants: Boolean(settings.includeEnchants) },
      compareSlot: entry?.compareSlot,
      pairedItemId: entry?.pairedItemId,
    });
    const model = buildTooltip(item, null, detail.gear, items, sets, { showSellPrice: Boolean(settings.showSellPrice), characterLevel: detail.level, comparison: settings.showStatDeltas ? comparison : null });
    setTooltipSources(item.sources ?? []);
    showTooltip(model, anchor);
  }

  useLayoutEffect(() => {
    if (!tooltip || mobile) return;
    const node = tipRef.current;
    const anchor = anchorRect.current;
    if (!node || !anchor) return;
    const tip = node.getBoundingClientRect();
    const next = placeTooltip(anchor, { width: tip.width, height: tip.height }, { width: window.innerWidth, height: window.innerHeight });
    setTipPos((current) => (current.x === next.x && current.y === next.y ? current : next));
  }, [tooltip, mobile]);

  useEffect(() => {
    if (!tooltip || mobile) return;
    const onResize = () => {
      const node = tipRef.current;
      const anchor = anchorRect.current;
      if (!node || !anchor) return;
      const tip = node.getBoundingClientRect();
      setTipPos(placeTooltip(anchor, { width: tip.width, height: tip.height }, { width: window.innerWidth, height: window.innerHeight }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [tooltip, mobile]);

  function saveUpgradeList(list: UpgradeList) {
    if (!detail) return;
    if (!persistCharacter(detail.id, { upgrades: list })) return;
    setUpgrades(list);
  }

  if (booting) return <main class="login"><p>Loading…</p></main>;

  const twoHand = detail ? resolvePieceItem(detail.gear.mainHand ?? { itemId: 0, displayName: "", variant: null, enchantments: [], durability: null, instanceOverrides: null }, items)?.inventoryType === "TWOHWEAPON" : false;
  const accent = String(settings.themeAccent || "#c8a24a");
  const useWowhead = settings.tooltipProvider === "wowhead" && wowheadReady && !mobile;

  return (
    <div class={settings.compactMode ? "compact" : ""} style={{ ["--accent" as string]: accent }}>
      <header class="topbar">
        <strong>WoW Forever Armory</strong>
        <label class="character-picker">
          Character
          <select aria-label="Character switcher" value={selected} onChange={(event) => {
            const id = (event.target as HTMLSelectElement).value;
            selectedRef.current = id;
            setSelected(id);
            applyCharacterSettings(id);
            void openCharacter(id, "push");
          }}>
            {characters.map((character) => <option key={character.id} value={character.id}>{character.displayName}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => go("armory")}>Armory</button>
        <button type="button" onClick={() => go("settings")}>Settings</button>
      </header>
      {storageNote ? <p role="status">{storageNote}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      {view === "settings" ? <SettingsPanel settings={settings} schema={SCHEMA} profiles={profiles} characters={characters} charSettings={charSettings} characterId={selected} detail={detail} onSaved={(next) => {
          const saved = saveSettings(next);
          if (!saved.ok) {
            setMessage(saved.message ?? "This change was not saved.");
            setStorageNote(storageBanner());
            return;
          }
          setSettings(next);
          setStorageNote(storageBanner());
        }} onChar={(next) => { setCharSettings(next); }} onNotice={(text) => { setMessage(text); setStorageNote(storageBanner()); }} onSaveWeights={(characterId, weights) => saveWeights(characterId, weights)} onRefresh={() => void refresh()} onReset={() => {
        resetLocalData(characters.map((character) => character.id));
        setSettings(loadSettings());
        if (selected) {
          loadedCharacterRef.current = "";
          void loadHome(selected);
        }
      }} onImport={(data) => {
        importLocalData(data);
        setSettings(loadSettings());
        setStorageNote(storageBanner());
        loadedCharacterRef.current = "";
        void loadHome(selected);
      }} /> : null}
      {view === "armory" ? (
        <div class={`app-shell ${tab === "character" ? "show-character" : "show-upgrades"}`}>
          <section class="panel-character">
            {characters.length === 0 ? <p>Add a character to start.</p> : null}
            {detail ? (
              <>
                <CharacterHeader key={detail.id} detail={detail} publishedName={publishedName(detail.id)} onRefresh={() => void refresh()} onRenamed={(name) => {
                  if (!persistCharacter(detail.id, { displayName: name })) return;
                  void openCharacter(detail.id);
                }} />
                <Paperdoll key={detail.id} gear={detail.gear} items={items} renderUrl={detail.character.media.renderUrl} renderBounds={detail.character.media.renderBounds} characterName={detail.displayName} race={detail.character.race} className={detail.character.className} twoHand={twoHand} iconSize={Number(settings.iconSize || 48)} wowhead={useWowhead} openOnFocus={!mobile} onOpen={openSlot} onHover={hoverSlot} onCloseSoon={scheduleClose} onPin={() => setPinned(true)} />
                {totals ? <StatsPanel totals={totals.stats} enchant={totals.enchantStats} shadow={totals.effectiveShadowDamage} classId={detail.classId} /> : null}
                <SuffixEditor detail={detail} onSaved={(gear) => {
                  if (!persistCharacter(detail.id, { gear })) return;
                  void openCharacter(detail.id);
                }} />
                <AddCharacter />
              </>
            ) : <AddCharacter />}
          </section>
          <aside class="panel panel-upgrades">
            <h2>Upgrades</h2>
            {detail && upgrades ? <UpgradePanel detail={detail} list={upgrades} items={upgradeItems} gearItems={items} sets={sets} settings={settings} profile={profile} mobile={mobile} onOpen={openUpgrade} onCloseSoon={scheduleClose} onCloseTooltip={closeTooltip} onDismissTooltip={dismissTooltip} onChange={saveUpgradeList} onEquip={(gear) => {
              if (!persistCharacter(detail.id, { gear })) return;
              void openCharacter(detail.id);
            }} /> : <p>Add a character to start an upgrade list.</p>}
          </aside>
        </div>
      ) : null}
      <nav class="tabs" aria-label="Primary">
        <button type="button" class="tab" onClick={() => setTab("character")}>Character</button>
        <button type="button" class="tab" onClick={() => setTab("upgrades")}>Upgrades</button>
      </nav>
      {tooltip ? (
        <>
          {mobile ? <div class="backdrop" onClick={() => { if (Date.now() - openedAt.current < 400) return; closeTooltip(); }} style={{ position: "fixed", inset: 0, background: "#0008", zIndex: 19 }} /> : null}
          <div onMouseEnter={() => { if (closeTimer.current) window.clearTimeout(closeTimer.current); }} onMouseLeave={scheduleClose}>
            <TooltipView model={tooltip} mobile={mobile} onClose={closeTooltip} tipRef={tipRef} x={tipPos.x} y={tipPos.y} sources={tooltipSources} />
          </div>
        </>
      ) : null}
      <footer class="credit" style={{ padding: "12px 16px" }}>Item data from <a href="https://www.wowhead.com/forever">Wowhead</a> and <a href="https://worldofwarcraft.blizzard.com">Blizzard</a>.</footer>
    </div>
  );

  async function refresh() {
    if (!detail) return;
    filesRef.current = {};
    const itemMap = await loadItems();
    setItems(itemMap);
    setUpgradeItems(itemMap);
    setMessage("Character data reloaded. A full scrape runs from the GitHub Action.");
    await openCharacter(detail.id);
  }
}

function CharacterHeader(props: { detail: CharacterDetail; publishedName: string; onRefresh: () => void; onRenamed: (name: string) => void }) {
  const c = props.detail.character;
  const split = c.talents.map((talent) => talent.points).join("/");
  const specName = c.talents.find((talent) => talent.specId === props.detail.specId)?.name ?? props.detail.specId;
  const [name, setName] = useState(props.detail.displayName);
  const nameRef = useRef(props.detail.displayName);
  const edited = useRef(false);
  useEffect(() => {
    if (edited.current) return;
    nameRef.current = props.detail.displayName;
    setName(props.detail.displayName);
  }, [props.detail.id, props.detail.displayName]);
  return (
    <section class="header-card">
      <h1>{props.detail.displayName}</h1>
      <p>Level {c.level} {c.gender} {c.race} <span style={{ color: "#c4b5fd" }}>{c.className}</span> · {specName} {split}</p>
      <p>{c.faction} · {c.region.toUpperCase()} {c.rulesetName ?? c.ruleset} · {c.guild}</p>
      <p>Source {props.detail.snapshot.source} · refreshed {new Date(props.detail.snapshot.capturedAt).toLocaleString()}</p>
      <div class="character-tools">
        <button type="button" onClick={props.onRefresh}>Refresh</button>
        <label>Rename<input value={name} maxLength={24} onInput={(event) => {
          const next = (event.target as HTMLInputElement).value.slice(0, 24);
          edited.current = true;
          nameRef.current = next;
          setName(next);
        }} /></label>
        <button type="button" onClick={() => {
          const next = (nameRef.current.trim() || props.publishedName).slice(0, 24);
          edited.current = false;
          props.onRenamed(next);
        }}>Save name</button>
      </div>
    </section>
  );
}

function StatsPanel(props: { totals: Record<string, number>; enchant: Record<string, number>; shadow: number; classId: string }) {
  const preferred = ["armor", "stamina", "intellect", "spirit", "spellDamage", "shadowDamage", "fireDamage", "hit", "crit", "fireResist", "frostResist", "natureResist", "shadowResist", "arcaneResist"];
  const keys = [...preferred, ...Object.keys(props.totals).filter((key) => !preferred.includes(key))];
  return (
    <section class="stats">
      <h2>Stats from gear</h2>
      <dl>
        {keys.filter((key) => props.totals[key] || preferred.includes(key)).map((key) => (
          <>
            <dt key={`${key}-l`}>{statsConfig.stats.find((entry) => entry.id === key)?.label ?? key}</dt>
            <dd key={`${key}-v`}>{formatStat(key, props.totals[key] ?? 0)}</dd>
          </>
        ))}
        <dt>Effective shadow damage</dt>
        <dd>{props.shadow}</dd>
      </dl>
      {Object.keys(props.enchant).length ? <p>Enchant subtotal: {Object.entries(props.enchant).map(([key, value]) => `${key} +${value}`).join(", ")}</p> : null}
    </section>
  );
}

function formatStat(key: string, value: number) {
  return key === "hit" || key === "crit" || key === "dodge" || key === "parry" || key === "block" ? `${value}%` : String(value);
}

function qualityText(quality: number | undefined) {
  return qualities.qualities.find((entry) => entry.id === quality)?.textColor ?? "#ffffff";
}
function qualityBorder(quality: number | undefined) {
  return qualities.qualities.find((entry) => entry.id === quality)?.color ?? "#777";
}

function UpgradePanel(props: {
  detail: CharacterDetail;
  list: UpgradeList;
  items: Record<string, ItemDef>;
  gearItems: Record<string, ItemDef>;
  sets: ItemSet[];
  settings: Record<string, string | number | boolean>;
  profile: StatProfile;
  mobile: boolean;
  onOpen: (itemId: number, entryId: string, anchor: HTMLElement) => void;
  onCloseSoon: () => void;
  onCloseTooltip: () => void;
  onDismissTooltip: () => void;
  onChange: (list: UpgradeList) => void;
  onEquip: (gear: GearMap) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [slotFilter, setSlotFilter] = useState("");
  const [dungeonFilter, setDungeonFilter] = useState("");
  const [tierFilter, setTierFilter] = useState("");
  const [sortScore, setSortScore] = useState(false);
  const [tierName, setTierName] = useState("");
  const tiers = [...props.list.tiers].sort((a, b) => a.order - b.order);
  function patch(entryId: string, body: Record<string, unknown>) {
    props.onChange({
      ...props.list,
      revision: props.list.revision + 1,
      entries: props.list.entries.map((entry) => entry.id === entryId ? { ...entry, ...body } as typeof entry : entry),
    });
  }
  function move(entryId: string, direction: -1 | 1) {
    const entry = props.list.entries.find((row) => row.id === entryId);
    if (!entry) return;
    const siblings = props.list.entries.filter((row) => row.tierId === entry.tierId).sort((a, b) => a.rank - b.rank);
    const index = siblings.findIndex((row) => row.id === entryId);
    const swap = siblings[index + direction];
    if (!swap) return;
    props.onChange({
      ...props.list,
      revision: props.list.revision + 1,
      entries: props.list.entries.map((row) => {
        if (row.id === entry.id) return { ...row, rank: swap.rank };
        if (row.id === swap.id) return { ...row, rank: entry.rank };
        return row;
      }),
    });
  }
  function addItem(raw: string) {
    const item = findCachedItem(raw, { ...props.gearItems, ...props.items });
    if (!item) return;
    const tierId = props.list.tiers[0]?.id ?? "tier-1";
    const rank = Math.max(0, ...props.list.entries.filter((entry) => entry.tierId === tierId).map((entry) => entry.rank)) + 1;
    props.onChange({
      ...props.list,
      revision: props.list.revision + 1,
      entries: [...props.list.entries, {
        id: `local-${Date.now()}`,
        itemId: item.id,
        variant: null,
        tierId,
        rank,
        dungeonId: null,
        dungeonName: null,
        source: { type: "manual", name: "Manual", url: null },
        slot: item.allowedSlots[0] ?? "head",
        note: "",
        obtained: false,
        hidden: false,
        compareSlot: null,
        pairedItemId: null,
      }],
    });
    setQuery("");
  }
  return (
    <div>
      <button type="button" onClick={() => { props.onCloseTooltip(); setEditing((value) => !value); }}>{editing ? "Done editing" : "Edit list"}</button>
      <div class="priority-search">
        <label>Search priority list
          <input
            type="search"
            value={listSearch}
            placeholder="Item, boss, quest, or dungeon"
            onInput={(event) => { setListSearch((event.target as HTMLInputElement).value); props.onDismissTooltip(); }}
          />
        </label>
        {listSearch ? <button type="button" class="priority-search-clear" aria-label="Clear search" onClick={() => { setListSearch(""); props.onDismissTooltip(); }}>×</button> : null}
      </div>
      <div class="filters">
        <label>Slot<select value={slotFilter} onChange={(event) => { setSlotFilter((event.target as HTMLSelectElement).value); props.onDismissTooltip(); }}><option value="">All</option>{CANONICAL_SLOTS.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></label>
        <label>Dungeon<input value={dungeonFilter} onInput={(event) => { setDungeonFilter((event.target as HTMLInputElement).value); props.onDismissTooltip(); }} /></label>
        <label>Tier<select value={tierFilter} onChange={(event) => { setTierFilter((event.target as HTMLSelectElement).value); props.onDismissTooltip(); }}><option value="">All</option>{tiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.label}</option>)}</select></label>
        <label class="sort-score"><input type="checkbox" checked={sortScore} onChange={(event) => setSortScore((event.target as HTMLInputElement).checked)} /> Sort by score</label>
      </div>
      {props.list.entries.length === 0 ? <p>No upgrades yet. Add an item by ID, URL, or name.</p> : null}
      {props.list.entries.length > 0 && !props.list.entries.some((entry) => entryVisible(entry, props, { slotFilter, dungeonFilter, tierFilter, listSearch })) ? <p class="priority-empty">Not on your list</p> : null}
      {tiers.filter((tier) => !tierFilter || tier.id === tierFilter).map((tier) => {
        const entries = props.list.entries.filter((entry) => entry.tierId === tier.id && entryVisible(entry, props, { slotFilter, dungeonFilter, tierFilter, listSearch }));
        const scored = entries.map((entry) => {
          const item = props.items[String(entry.itemId)];
          const comparison = item ? compare(item, { gear: props.detail.gear, items: { ...props.gearItems, ...props.items }, sets: props.sets, weights: props.profile.weights, classId: props.detail.classId, level: props.detail.level, faction: props.detail.character.faction, options: { includeSets: Boolean(props.settings.includeSetBonuses), includeEnchants: Boolean(props.settings.includeEnchants) }, compareSlot: entry.compareSlot, pairedItemId: entry.pairedItemId }) : null;
          return { entry, comparison };
        });
        if (sortScore) scored.sort((a, b) => (b.comparison?.scoreDelta ?? 0) - (a.comparison?.scoreDelta ?? 0));
        else scored.sort((a, b) => a.entry.rank - b.entry.rank);
        const groups = new Map<string, typeof scored>();
        for (const row of scored) {
          const item = props.items[String(row.entry.itemId)];
          const key = item?.sources.map((source) => displayPlace(source)).find(Boolean) || row.entry.dungeonName || "Other";
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        const ordered = [...groups.entries()].sort((a, b) => Math.min(...a[1].map((row) => row.entry.rank)) - Math.min(...b[1].map((row) => row.entry.rank)));
        if (!scored.length) return null;
        return (
          <section key={tier.id}>
            <h3>{tier.label}</h3>
            {editing ? <button type="button" onClick={() => {
              const label = prompt("Tier name", tier.label);
              if (!label) return;
              props.onChange({ ...props.list, revision: props.list.revision + 1, tiers: props.list.tiers.map((item) => item.id === tier.id ? { ...item, label } : item) });
            }}>Rename tier</button> : null}
            {ordered.map(([dungeon, rows]) => (
              <div key={dungeon}>
                <h4>{dungeon}</h4>
                {rows.map(({ entry, comparison }) => {
                  const item = props.items[String(entry.itemId)];
                  const equipped = CANONICAL_SLOTS.some((slot) => props.detail.gear[slot]?.itemId === entry.itemId);
                  return (
                    <article class="upgrade" key={entry.id} draggable={editing && !listSearch.trim()} onDragStart={(event) => event.dataTransfer?.setData("text/plain", entry.id)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                      event.preventDefault();
                      const dragged = event.dataTransfer?.getData("text/plain");
                      if (!dragged || dragged === entry.id) return;
                      move(dragged, entry.rank < (props.list.entries.find((row) => row.id === dragged)?.rank ?? 0) ? -1 : 1);
                    }}>
                      <span>{entry.rank}</span>
                      <button type="button" class="slot" aria-label={`${item?.name ?? entry.itemId}`} onMouseEnter={(event) => props.onOpen(entry.itemId, entry.id, event.currentTarget)} onMouseLeave={props.onCloseSoon} onFocus={(event) => { if (!props.mobile) props.onOpen(entry.itemId, entry.id, event.currentTarget); }} onClick={(event) => props.onOpen(entry.itemId, entry.id, event.currentTarget)}>
                        <img src={item ? assetUrl(`icons/${item.icon}.jpg`) : assetUrl("icons/placeholder.svg")} alt="" style={{ borderColor: qualityBorder(item?.quality) }} onError={fallbackIcon} />
                      </button>
                      <div>
                        <strong style={{ color: qualityText(item?.quality) }}>{item?.name ?? entry.itemId}</strong>
                        <div>{entry.slot}{equipped ? " · Equipped" : ""}</div>
                        {item?.sources?.length ? <SourceDetail sources={item.sources} /> : (entry.dungeonName || entry.source.name ? <div>{[entry.dungeonName, entry.source.name].filter(Boolean).join(" · ")}</div> : null)}
                        {entry.note ? <div>{entry.note}</div> : null}
                        {comparison && props.settings.showStatDeltas !== false ? <div>{Object.entries(comparison.deltas).slice(0, 6).map(([key, value]) => <span key={key} class={value > 0 ? "delta-pos" : "delta-neg"}>{value > 0 ? "+" : "−"}{Math.abs(value)} {statLabel(key)} </span>)}</div> : null}
                        {comparison && props.settings.showScoreDeltas !== false ? <div>Score {comparison.scoreDelta > 0 ? "+" : "−"}{Math.abs(comparison.scoreDelta)}</div> : null}
                        {comparison?.setDelta && Object.keys(comparison.setDelta).length ? <div>Set bonus change: {Object.entries(comparison.setDelta).map(([key, value]) => `${value > 0 ? "+" : "−"}${Math.abs(value)} ${statLabel(key)}`).join(", ")}</div> : null}
                        {entry.slot === "finger" || entry.slot === "finger1" || entry.slot === "finger2" ? (
                          <label>Compare slot
                            <select value={entry.compareSlot ?? comparison?.compareSlot ?? ""} onChange={(event) => patch(entry.id, { compareSlot: (event.target as HTMLSelectElement).value })}>
                              <option value="finger1">Finger 1</option>
                              <option value="finger2">Finger 2</option>
                            </select>
                          </label>
                        ) : null}
                        {editing ? (
                          <div>
                            <button type="button" onClick={() => move(entry.id, -1)}>Move up</button>
                            <button type="button" onClick={() => move(entry.id, 1)}>Move down</button>
                            <label>Tier<select value={entry.tierId} onChange={(event) => patch(entry.id, { tierId: (event.target as HTMLSelectElement).value })}>{tiers.map((itemTier) => <option key={itemTier.id} value={itemTier.id}>{itemTier.label}</option>)}</select></label>
                            <label>Source<input defaultValue={entry.source.name} onBlur={(event) => patch(entry.id, { source: { ...entry.source, name: (event.target as HTMLInputElement).value } })} /></label>
                            <label>Note<input defaultValue={entry.note} onBlur={(event) => patch(entry.id, { note: (event.target as HTMLInputElement).value })} /></label>
                            <label>Paired item ID<input defaultValue={entry.pairedItemId ?? ""} onBlur={(event) => patch(entry.id, { pairedItemId: Number((event.target as HTMLInputElement).value) || null })} /></label>
                            <label><input type="checkbox" checked={entry.obtained} onChange={(event) => patch(entry.id, { obtained: (event.target as HTMLInputElement).checked })} /> Obtained</label>
                            <label><input type="checkbox" checked={entry.hidden} onChange={(event) => patch(entry.id, { hidden: (event.target as HTMLInputElement).checked })} /> Hidden</label>
                            <button type="button" onClick={() => {
                              if (!item || !comparison) return;
                              if (!confirm(`Equip ${item.name}? ${comparison.notes.join(" ")}`)) return;
                              const gear: GearMap = { ...props.detail.gear };
                              for (const slot of comparison.replacedSlots) gear[slot] = null;
                              const place = comparison.candidateSlots[0];
                              if (place) gear[place] = { itemId: item.id, displayName: item.name, variant: entry.variant, enchantments: [], durability: null, instanceOverrides: null };
                              props.onEquip(gear);
                            }}>Equip</button>
                            <button type="button" onClick={() => props.onChange({ ...props.list, revision: props.list.revision + 1, entries: props.list.entries.filter((row) => row.id !== entry.id) })}>Delete</button>
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            ))}
          </section>
        );
      })}
      {editing ? (
        <form class="upgrade-editor" onSubmit={(event) => { event.preventDefault(); props.onCloseTooltip(); addItem(query); }}>
          <label>Add item by ID, URL, or name<input value={query} onInput={(event) => setQuery((event.target as HTMLInputElement).value)} /></label>
          <button type="submit">Add item</button>
          <label>New tier<input value={tierName} onInput={(event) => setTierName((event.target as HTMLInputElement).value)} /></label>
          <button type="button" onClick={() => {
            if (!tierName.trim()) return;
            props.onChange({ ...props.list, revision: props.list.revision + 1, tiers: [...props.list.tiers, { id: `tier-${Date.now()}`, label: tierName.trim(), order: props.list.tiers.length + 1 }] });
            setTierName("");
          }}>Create tier</button>
        </form>
      ) : null}
    </div>
  );
}

function AddCharacter() {
  const [url, setUrl] = useState("");
  const [realm, setRealm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [issueUrl, setIssueUrl] = useState("");
  return (
    <form class="stack" onSubmit={(event) => {
      event.preventDefault();
      setError(null);
      setIssueUrl("");
      const parsed = parseArmoryUrl(url);
      const realmValue = realm.trim().toLowerCase();
      if (!parsed || !isAllowedRealm(realmValue)) {
        setError("Invalid armory URL");
        return;
      }
      const next = addCharacterIssueUrl(parsed, undefined, realmValue);
      setIssueUrl(next);
      window.open(next, "_blank", "noopener,noreferrer");
    }}>
      <h2>Add character</h2>
      <p>Requests are processed automatically within a few minutes, then published by the next scrape.</p>
      <label>Armory URL<input value={url} maxLength={300} onInput={(event) => setUrl((event.target as HTMLInputElement).value)} /></label>
      <label>Realm (optional)<input value={realm} maxLength={24} onInput={(event) => setRealm((event.target as HTMLInputElement).value)} /></label>
      <button type="submit">Add character</button>
      {error ? <p role="alert">{error}</p> : null}
      {issueUrl ? <p><a href={issueUrl} target="_blank" rel="noreferrer">Open GitHub issue to add this character</a></p> : null}
    </form>
  );
}

function SuffixEditor(props: { detail: CharacterDetail; onSaved: (gear: GearMap) => void }) {
  const unresolved = CANONICAL_SLOTS.filter((slot) => {
    const piece = props.detail.gear[slot];
    return piece?.variant && !piece.variant.resolvedItemKey;
  });
  const [slot, setSlot] = useState<string>(unresolved[0] ?? "");
  const [suffix, setSuffix] = useState("");
  const [stats, setStats] = useState("");
  if (!unresolved.length) return null;
  return (
    <form class="stack" onSubmit={(event) => {
      event.preventDefault();
      const piece = props.detail.gear[slot as SlotId];
      if (!piece) return;
      const manualAddedStats = Object.fromEntries(stats.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
        const [key, value] = part.split("=");
        return [key!.trim(), Number(value)];
      }));
      const gear = { ...props.detail.gear, [slot]: { ...piece, variant: { suffixName: suffix, rand: piece.variant?.rand ?? null, bonusIds: piece.variant?.bonusIds ?? [], resolvedItemKey: null, manualAddedStats } } };
      props.onSaved(gear);
    }}>
      <h2>Manual suffix</h2>
      <label>Slot<select value={slot} onChange={(event) => setSlot((event.target as HTMLSelectElement).value)}>{unresolved.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select></label>
      <label>Suffix name<input value={suffix} onInput={(event) => setSuffix((event.target as HTMLInputElement).value)} /></label>
      <label>Added stats, like intellect=10, stamina=5<input value={stats} onInput={(event) => setStats((event.target as HTMLInputElement).value)} /></label>
      <button type="submit">Save suffix</button>
    </form>
  );
}

function SettingsPanel(props: {
  settings: Record<string, string | number | boolean>;
  schema: SchemaEntry[];
  profiles: StatProfile[];
  characters: CharacterSummary[];
  charSettings: { revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string };
  characterId: string;
  detail: CharacterDetail | null;
  onSaved: (settings: Record<string, string | number | boolean>) => void;
  onChar: (value: { revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string }) => void;
  onNotice: (message: string) => void;
  onSaveWeights: (characterId: string, weights: Record<string, number>) => void;
  onRefresh: () => void;
  onReset: () => void;
  onImport: (data: unknown) => void;
}) {
  const sections = ["basic", "advanced"] as const;
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const characterReady = Boolean(props.characterId && props.detail && props.detail.id === props.characterId);
  const savedWeights = useMemo(() => ({
    ...resolveProfile(props.detail?.classId ?? "generic", props.detail?.specId ?? "generic", props.charSettings.weightOverrides, props.charSettings.statProfileId, props.profiles.length ? props.profiles : listProfiles()).weights,
    ...props.charSettings.weightOverrides,
  }), [props.detail?.classId, props.detail?.specId, props.charSettings.statProfileId, props.charSettings.weightOverrides, props.charSettings.revision]);
  function saveUser(key: string, value: string | number | boolean) {
    props.onSaved({ ...props.settings, [key]: value });
  }
  function saveChar(patch: Partial<CharacterLocal>) {
    if (!characterReady) return;
    const next = { ...loadCharacterLocal(props.characterId), ...patch };
    const saved = saveCharacterLocal(props.characterId, next);
    if (!saved.ok) {
      props.onNotice(saved.message ?? "This change was not saved.");
      return;
    }
    props.onChar({
      revision: props.charSettings.revision + 1,
      statProfileId: next.statProfileId,
      weightOverrides: next.weightOverrides,
      comparisonPreference: next.comparisonPreference,
    });
  }
  return (
    <section class="settings stack">
      <h1>Settings</h1>
      {sections.map((section) => (
        <fieldset key={section}>
          <legend>{section === "basic" ? "Basic" : "Advanced"}</legend>
          {props.schema.filter((entry) => entry.section === section && entry.scope !== "character").map((entry) => (
            <SettingControl key={entry.key} entry={entry} value={props.settings[entry.key]} onChange={(value) => saveUser(entry.key, value)} />
          ))}
          {section === "basic" ? (
            <div class="swatches">
              {SWATCHES.map((color) => <button key={color} type="button" class="swatch" aria-label={`Accent ${color}`} style={{ background: color }} onClick={() => saveUser("themeAccent", color)} />)}
            </div>
          ) : null}
        </fieldset>
      ))}
      <label>Stat profile
        <select disabled={!characterReady} value={props.charSettings.statProfileId ?? ""} onChange={(event) => {
          saveChar({ statProfileId: (event.target as HTMLSelectElement).value || null });
        }}>
          <option value="">Spec default</option>
          {props.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}{profile.startingDefault ? " (starting default)" : ""}</option>)}
        </select>
      </label>
      {props.schema.filter((entry) => entry.scope === "character").map((entry) => (
        <SettingControl key={entry.key} entry={entry} value={props.charSettings.comparisonPreference} disabled={!characterReady} onChange={(value) => saveChar({ comparisonPreference: String(value) })} />
      ))}
      <WeightEditor key={props.characterId} weights={savedWeights} syncKey={`${props.characterId}:${props.charSettings.revision}`} disabled={!characterReady} onSave={(weightOverrides) => props.onSaveWeights(props.characterId, weightOverrides)} />
      <label>Copy weights to
        <select disabled={!characterReady} onChange={(event) => {
          const target = (event.target as HTMLSelectElement).value;
          if (!target || !characterReady) return;
          const current = loadCharacterLocal(target);
          const saved = saveCharacterLocal(target, { ...current, weightOverrides: props.charSettings.weightOverrides, statProfileId: props.charSettings.statProfileId });
          if (!saved.ok) props.onNotice(saved.message ?? "This change was not saved.");
        }}>
          <option value="">Choose a character</option>
          {props.characters.filter((character) => character.id !== props.characterId).map((character) => <option key={character.id} value={character.id}>{character.displayName}</option>)}
        </select>
      </label>
      <button type="button" disabled={!characterReady} onClick={props.onRefresh}>Refresh now</button>
      <button type="button" onClick={props.onReset}>Reset settings</button>
      <fieldset>
        <legend>Advanced</legend>
        <button type="button" onClick={() => download("armory-local.json", exportLocalData(props.characters.map((character) => character.id)))}>Export local data</button>
        <label>Import local data<textarea value={importText} onInput={(event) => setImportText((event.target as HTMLTextAreaElement).value)} /></label>
        <button type="button" onClick={() => {
          try {
            props.onImport(JSON.parse(importText));
            setImportError(null);
            setImportText("");
          } catch (error) {
            setImportError(error instanceof Error ? error.message : "Import failed");
          }
        }}>Import local data</button>
        {importError ? <p role="alert">{importError}</p> : null}
      </fieldset>
      {characterReady ? null : <p>Character settings load after the character is ready.</p>}
    </section>
  );
}

function download(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

function SettingControl(props: { entry: { key: string; type: string; label: string; options?: { value: string; label: string }[]; min?: number; max?: number }; value: string | number | boolean | undefined; disabled?: boolean; onChange: (value: string | number | boolean) => void }) {
  if (props.entry.type === "boolean") {
    return <label><input type="checkbox" disabled={props.disabled} checked={Boolean(props.value)} onChange={(event) => props.onChange((event.target as HTMLInputElement).checked)} /> {props.entry.label}</label>;
  }
  if (props.entry.type === "enum") {
    return <label>{props.entry.label}<select disabled={props.disabled} value={String(props.value ?? "")} onChange={(event) => props.onChange((event.target as HTMLSelectElement).value)}>{props.entry.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
  }
  if (props.entry.type === "number") {
    return <label>{props.entry.label}<input type="number" disabled={props.disabled} min={props.entry.min} max={props.entry.max} value={String(props.value ?? "")} onChange={(event) => props.onChange(Number((event.target as HTMLInputElement).value))} /></label>;
  }
  if (props.entry.type === "color") {
    return <label>{props.entry.label}<input type="color" disabled={props.disabled} value={String(props.value ?? "#c8a24a")} onChange={(event) => props.onChange((event.target as HTMLInputElement).value)} /></label>;
  }
  return <label>{props.entry.label}<input type="text" disabled={props.disabled} value={String(props.value ?? "")} onChange={(event) => props.onChange((event.target as HTMLInputElement).value)} /></label>;
}

function WeightEditor(props: { weights: Record<string, number>; syncKey: string; disabled?: boolean; onSave: (weights: Record<string, number>) => void }) {
  const [weights, setWeights] = useState(props.weights);
  const dirty = useRef(false);
  const characterKey = props.syncKey.split(":")[0];
  const seenCharacter = useRef(characterKey);
  useEffect(() => {
    if (seenCharacter.current !== characterKey) {
      seenCharacter.current = characterKey;
      dirty.current = false;
      setWeights(props.weights);
      return;
    }
    if (dirty.current) return;
    setWeights(props.weights);
  }, [characterKey, props.syncKey, props.weights]);
  return (
    <fieldset disabled={props.disabled}>
      <legend>Stat weights</legend>
      {statsConfig.stats.map((stat) => (
        <label key={stat.id}>{stat.label}
          <input type="number" step="0.01" disabled={props.disabled} value={String(weights[stat.id] ?? 0)} onInput={(event) => {
            dirty.current = true;
            setWeights({ ...weights, [stat.id]: Number((event.target as HTMLInputElement).value) });
          }} />
        </label>
      ))}
      <button type="button" disabled={props.disabled} onClick={() => {
        dirty.current = false;
        props.onSave(weights);
      }}>Save weights</button>
    </fieldset>
  );
}

function entryVisible(
  entry: UpgradeEntry,
  props: { items: Record<string, ItemDef>; settings: Record<string, string | number | boolean> },
  filters: { slotFilter: string; dungeonFilter: string; tierFilter: string; listSearch: string },
): boolean {
  if (filters.tierFilter && entry.tierId !== filters.tierFilter) return false;
  if (!props.settings.showObtained && entry.obtained) return false;
  if (!props.settings.showHidden && entry.hidden) return false;
  if (filters.slotFilter && entry.slot !== filters.slotFilter && !entry.slot.startsWith(filters.slotFilter)) return false;
  if (filters.dungeonFilter) {
    const item = props.items[String(entry.itemId)];
    const place = item?.sources.map((source) => displayPlace(source)).find(Boolean) ?? entry.dungeonName ?? "";
    if (!place.toLowerCase().includes(filters.dungeonFilter.toLowerCase())) return false;
  }
  return matchesEntrySearch(entry, props.items, filters.listSearch);
}

function matchesEntrySearch(entry: UpgradeEntry, items: Record<string, ItemDef>, query: string): boolean {
  const item = items[String(entry.itemId)];
  const sourceNames = [entry.source.name, ...(item?.sources.map((source) => source.name) ?? [])];
  const places = [
    entry.dungeonName ?? "",
    ...(item?.sources.flatMap((source) => [source.wing ?? "", source.zoneName ?? "", displayPlace(source) ?? ""]) ?? []),
  ];
  return matchesPrioritySearch(query, { itemName: item?.name ?? String(entry.itemId), sourceNames, places });
}
