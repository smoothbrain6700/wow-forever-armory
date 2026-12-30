import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import qualities from "../../../data/config/qualities.json" with { type: "json" };
import statsConfig from "../../../data/config/stats.json" with { type: "json" };
import { computeTotals, resolvePieceItem } from "../../shared/domain/stats";
import { compare } from "../../shared/domain/compare";
import { listProfiles, resolveProfile } from "../../shared/domain/stat-profiles";
import { placeTooltip } from "../tooltip-place";
import { buildTooltip, statLabel, type TooltipModel } from "../../shared/domain/tooltip-model";
import { CANONICAL_SLOTS, type CharacterDetail, type CharacterSummary, type GearMap, type ItemDef, type ItemSet, type SlotId, type StatProfile, type UpgradeList } from "../../shared/types";
import { api, ApiError } from "../api-client";
import { Login } from "../views/Login";
import { Paperdoll } from "../views/Paperdoll";
import { TooltipView } from "../views/Tooltip";

interface Me { user: { id: string; displayName: string; role: "admin" | "member" }; space: { id: string; name: string } }
interface SchemaEntry { key: string; type: string; label: string; section: string; scope?: string; options?: { value: string; label: string }[]; min?: number; max?: number }

const SWATCHES = ["#c8a24a", "#4aa3ff", "#c77dff", "#1eff00", "#ff8000", "#f3ead7"];

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [detail, setDetail] = useState<CharacterDetail | null>(null);
  const [items, setItems] = useState<Record<string, ItemDef>>({});
  const [sets, setSets] = useState<ItemSet[]>([]);
  const [upgrades, setUpgrades] = useState<UpgradeList | null>(null);
  const [upgradeItems, setUpgradeItems] = useState<Record<string, ItemDef>>({});
  const [settings, setSettings] = useState<Record<string, string | number | boolean>>({});
  const [settingsRevision, setSettingsRevision] = useState(1);
  const [schema, setSchema] = useState<SchemaEntry[]>([]);
  const [siteSettings, setSiteSettings] = useState<Record<string, string | number | boolean>>({});
  const [siteRevision, setSiteRevision] = useState(1);
  const [charSettings, setCharSettings] = useState<{ revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string }>({ revision: 1, statProfileId: null, weightOverrides: {}, comparisonPreference: "auto" });
  const [profiles, setProfiles] = useState<StatProfile[]>([]);
  const [tab, setTab] = useState<"character" | "upgrades">("character");
  const [view, setView] = useState<"armory" | "settings" | "admin">("armory");
  const [tooltip, setTooltip] = useState<TooltipModel | null>(null);
  const [tipPos, setTipPos] = useState({ x: 0, y: 0 });
  const [mobile, setMobile] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [wowheadReady, setWowheadReady] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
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
  const weightSaveSeq = useRef(0);
  const charEditEpoch = useRef(0);
  const charWriteChain = useRef(Promise.resolve());
  const selectedRef = useRef(selected);
  viewRef.current = view;
  selectedRef.current = selected;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    api<Me>("/api/auth/me").then(setMe).catch(() => setMe(null)).finally(() => setBooting(false));
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!me) return;
    void loadHome().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "The armory could not be loaded.");
    });
  }, [me]);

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
      else if (hash.startsWith("#/admin")) setView("admin");
      else setView("armory");
    };
    syncViewFromHash();
    window.addEventListener("popstate", syncViewFromHash);
    window.addEventListener("hashchange", syncViewFromHash);
    return () => {
      window.removeEventListener("popstate", syncViewFromHash);
      window.removeEventListener("hashchange", syncViewFromHash);
    };
  }, []);

  useEffect(() => {
    if (view !== "settings" || !selected) return;
    void reloadCharSettings(selected);
  }, [view, selected]);

  function go(next: "armory" | "settings" | "admin") {
    setView(next);
    const hash = next === "armory" ? (selected ? `#/characters/${selected}` : "") : next === "settings" ? (selected ? `#/settings/${selected}` : "#/settings") : `#/${next}`;
    const url = `${window.location.pathname}${window.location.search}${hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (current !== url) history.pushState({ view: next }, "", url);
  }

  async function loadHome() {
    const [chars, sett, prof] = await Promise.all([
      api<{ characters: CharacterSummary[] }>("/api/characters"),
      api<{ settings: Record<string, string | number | boolean>; revision: number; schema: SchemaEntry[] }>("/api/settings"),
      api<{ profiles: StatProfile[] }>("/api/profiles"),
    ]);
    setCharacters(chars.characters);
    setSettings(sett.settings);
    setSettingsRevision(sett.revision);
    setSchema(sett.schema ?? []);
    setProfiles(prof.profiles);
    const hash = window.location.hash.match(/(?:characters|settings)\/([0-9a-f-]+)/);
    const stored = sessionStorage.getItem("wfa-character") || "";
    const storedId = chars.characters.some((character) => character.id === stored) ? stored : "";
    const preferred = hash?.[1] || storedId || String(sett.settings.defaultCharacterId || "") || chars.characters[0]?.id || "";
    if (preferred) await openCharacter(preferred, sett.settings, false);
    if (me?.user.role === "admin") {
      const site = await api<{ settings: Record<string, string | number | boolean>; revision: number }>("/api/admin/settings");
      setSiteSettings(site.settings);
      setSiteRevision(site.revision);
    }
  }

  async function openCharacter(id: string, sett = settings, allowAutoRefresh = true) {
    const data = await api<{ character: CharacterDetail; items: Record<string, ItemDef>; sets: ItemSet[] }>(`/api/characters/${id}`);
    const list = await api<{ list: UpgradeList }>(`/api/characters/${id}/upgrades`);
    const settingsEpoch = charEditEpoch.current;
    const cset = await api<{ settings: { statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference?: string }; revision: number }>(`/api/characters/${id}/settings`);
    const loaded: Record<string, ItemDef> = {};
    for (const entry of list.list.entries) {
      const item = await api<{ item: ItemDef }>(`/api/items/${entry.itemId}`);
      loaded[String(entry.itemId)] = item.item;
    }
    setSelected(id);
    setDetail(data.character);
    setItems(data.items);
    setSets(data.sets);
    setUpgrades(list.list);
    setUpgradeItems(loaded);
    const staleSettings = settingsEpoch !== charEditEpoch.current || (selectedRef.current === id && cset.revision < charRevisionRef.current);
    if (!staleSettings && (cset.revision >= charRevisionRef.current || selectedRef.current !== id)) {
      setCharSettings({
        revision: cset.revision,
        statProfileId: cset.settings.statProfileId,
        weightOverrides: cset.settings.weightOverrides ?? {},
        comparisonPreference: cset.settings.comparisonPreference ?? "auto",
      });
      charRevisionRef.current = cset.revision;
    }
    setReadOnly(false);
    sessionStorage.setItem("wfa-character", id);
    const hash = window.location.hash;
    const onSettings = viewRef.current === "settings" || hash.startsWith("#/settings");
    const onAdmin = viewRef.current === "admin" || hash.startsWith("#/admin");
    if (onSettings) {
      const next = `#/settings/${id}`;
      if (hash !== next) history.replaceState({ view: "settings" }, "", `${window.location.pathname}${window.location.search}${next}`);
    } else if (!onAdmin) {
      const next = `#/characters/${id}`;
      if (hash !== next) history.replaceState({ view: "armory" }, "", `${window.location.pathname}${window.location.search}${next}`);
    }
    if (allowAutoRefresh && sett.autoRefreshOnOpen) {
      const captured = new Date(data.character.snapshot.capturedAt).getTime();
      if (Date.now() - captured > 6 * 60 * 60 * 1000) {
        const startedRevision = list.list.revision;
        void api<{ character: CharacterDetail; refreshed: boolean }>(`/api/characters/${id}/refresh`, { method: "POST", body: JSON.stringify({ revision: data.character.revision }) })
          .then(async (result) => {
            if (!result.refreshed) return;
            const latest = await api<{ list: UpgradeList }>(`/api/characters/${id}/upgrades`);
            if (latest.list.revision === startedRevision) await openCharacter(id, sett, false);
          })
          .catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    if (!upgrades) return;
    const missing = upgrades.entries.filter((entry) => !upgradeItems[String(entry.itemId)]);
    if (!missing.length) return;
    void Promise.all(missing.map((entry) => api<{ item: ItemDef }>(`/api/items/${entry.itemId}`))).then((rows) => {
      setUpgradeItems((current) => {
        const next = { ...current };
        for (const row of rows) next[String(row.item.id)] = row.item;
        return next;
      });
    });
  }, [upgrades]);

  async function signIn(key: string) {
    setLoginError(null);
    try {
      const session = await api<Me>("/api/auth/redeem", { method: "POST", body: JSON.stringify({ key: key.trim() }) });
      setMe(session);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Sign in failed");
    }
  }

  const profile = useMemo(() => {
    const source = profiles.length ? profiles : listProfiles();
    if (!detail) return resolveProfile("generic", "generic", null, null, source);
    return resolveProfile(detail.classId, detail.specId, charSettings.weightOverrides, charSettings.statProfileId, source);
  }, [detail, charSettings, profiles]);

  function enqueueCharWrite(task: () => Promise<void>) {
    const run = charWriteChain.current.then(task, task);
    charWriteChain.current = run.then(() => undefined, () => undefined);
    return run;
  }

  function noteCharEdit() {
    charEditEpoch.current += 1;
  }

  async function reloadCharSettings(characterId: string) {
    await charWriteChain.current;
    if (selectedRef.current !== characterId) return;
    // Ignore a reload that started before a newer local edit or save.
    const epoch = charEditEpoch.current;
    const cset = await api<{ settings: { statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference?: string }; revision: number }>(`/api/characters/${characterId}/settings`);
    if (selectedRef.current !== characterId) return;
    if (epoch !== charEditEpoch.current) return;
    if (cset.revision < charRevisionRef.current) return;
    charRevisionRef.current = cset.revision;
    setCharSettings({
      revision: cset.revision,
      statProfileId: cset.settings.statProfileId,
      weightOverrides: cset.settings.weightOverrides ?? {},
      comparisonPreference: cset.settings.comparisonPreference ?? "auto",
    });
  }

  async function saveWeights(weightOverrides: Record<string, number>) {
    const characterId = selectedRef.current;
    if (!characterId) return;
    const seq = ++weightSaveSeq.current;
    noteCharEdit();
    setCharSettings((current) => ({ ...current, weightOverrides }));
    await enqueueCharWrite(async () => {
      try {
        const result = await api<{ revision: number }>(`/api/characters/${characterId}/settings`, {
          method: "PATCH",
          body: JSON.stringify({ revision: charRevisionRef.current, weightOverrides }),
        });
        // Adopt the server revision so the next save does not 409.
        charRevisionRef.current = result.revision;
        if (seq !== weightSaveSeq.current) {
          setCharSettings((current) => ({ ...current, revision: result.revision }));
          return;
        }
        setCharSettings((current) => ({ ...current, revision: result.revision, weightOverrides }));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Weights could not be saved.");
      }
    });
  }

  const totals = useMemo(() => {
    if (!detail) return null;
    return computeTotals(detail.gear, items, sets, { includeSets: true, includeEnchants: false });
  }, [detail, items, sets]);

  function closeTooltip() {
    setTooltip(null);
    setPinned(false);
    restoringFocus.current = triggerRef.current;
    triggerRef.current?.focus();
    restoringFocus.current = null;
    if (mobile) window.scrollTo(0, scrollRef.current);
  }

  function scheduleClose() {
    if (pinned || mobile || settings.tooltipTrigger === "click") return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setTooltip(null), 180);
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
    if (model) showTooltip(model, anchor);
  }

  function hoverSlot(slot: SlotId, anchor: HTMLElement) {
    if (mobile || settings.tooltipTrigger === "click") return;
    if (settings.tooltipProvider === "wowhead" && wowheadReady) return;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => openSlot(slot, anchor), 180);
  }

  async function openUpgrade(itemId: number, entryId: string, anchor: HTMLElement) {
    if (restoringFocus.current === anchor) {
      restoringFocus.current = null;
      return;
    }
    restoringFocus.current = null;
    if (!detail || !upgrades) return;
    const item = upgradeItems[String(itemId)] ?? (await api<{ item: ItemDef }>(`/api/items/${itemId}`)).item;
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

  if (booting) return <main class="login"><p>Loading…</p></main>;
  if (!me) return <Login onSubmit={signIn} error={loginError} />;

  const twoHand = detail ? resolvePieceItem(detail.gear.mainHand ?? { itemId: 0, displayName: "", variant: null, enchantments: [], durability: null, instanceOverrides: null }, items)?.inventoryType === "TWOHWEAPON" : false;
  const accent = String(settings.themeAccent || "#c8a24a");
  const useWowhead = settings.tooltipProvider === "wowhead" && wowheadReady && !mobile;

  return (
    <div class={settings.compactMode ? "compact" : ""} style={{ ["--accent" as string]: accent }}>
      <header class="topbar">
        <strong>WoW Forever Armory</strong>
        <label>
          Character
          <select aria-label="Character switcher" value={selected} onChange={(event) => {
            const id = (event.target as HTMLSelectElement).value;
            void openCharacter(id);
            void api<{ settings: Record<string, string | number | boolean>; revision: number }>("/api/settings", { method: "PATCH", body: JSON.stringify({ revision: settingsRevision, patch: { defaultCharacterId: id } }) }).then((result) => { setSettings(result.settings); setSettingsRevision(result.revision); }).catch(() => undefined);
          }}>
            {characters.map((character) => <option key={character.id} value={character.id}>{character.displayName}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => go("armory")}>Armory</button>
        <button type="button" onClick={() => go("settings")}>Settings</button>
        {me.user.role === "admin" ? <button type="button" onClick={() => go("admin")}>Admin keys</button> : null}
        <button type="button" onClick={() => void api("/api/auth/logout", { method: "POST", body: "{}" }).then(() => setMe(null))}>Sign out</button>
      </header>
      {message ? <p role="status">{message}</p> : null}
      {readOnly ? <p class="readonly-banner">Read-only view of a friend space.</p> : null}
      {view === "settings" ? <SettingsPanel settings={settings} schema={schema} revision={settingsRevision} site={siteSettings} siteRevision={siteRevision} admin={me.user.role === "admin"} profiles={profiles} characters={characters} charSettings={charSettings} characterId={selected} detail={detail} onSaved={(next, rev) => { setSettings(next); setSettingsRevision(rev); }} onSite={(next, rev) => { setSiteSettings(next); setSiteRevision(rev); }} onChar={(next) => { noteCharEdit(); charRevisionRef.current = next.revision; setCharSettings(next); }} onCharEdit={noteCharEdit} onSaveWeights={(weights) => saveWeights(weights)} onReload={() => selected && void openCharacter(selected)} onRefresh={() => detail && void refresh()} onViewSpace={(spaceId) => void viewFriendSpace(spaceId)} /> : null}
      {view === "admin" && me.user.role === "admin" ? <AdminKeys /> : null}
      {view === "armory" ? (
        <div class={`app-shell ${tab === "character" ? "show-character" : "show-upgrades"}`}>
          <section class="panel-character">
            {characters.length === 0 ? <p>Add a character to start. Your space is private.</p> : null}
            {detail ? (
              <>
                <CharacterHeader detail={detail} readOnly={readOnly} onRefresh={() => void refresh()} onRenamed={() => void loadHome()} onDeleted={() => void loadHome()} />
                <Paperdoll gear={detail.gear} items={items} renderUrl={detail.character.media.renderUrl} twoHand={twoHand} iconSize={Number(settings.iconSize || 48)} wowhead={useWowhead} openOnFocus={!mobile} onOpen={openSlot} onHover={hoverSlot} onCloseSoon={scheduleClose} onPin={() => setPinned(true)} />
                {totals ? <StatsPanel totals={totals.stats} enchant={totals.enchantStats} shadow={totals.effectiveShadowDamage} classId={detail.classId} /> : null}
                {!readOnly ? <SuffixEditor detail={detail} onSaved={() => void openCharacter(detail.id)} /> : null}
                {!readOnly ? <AddCharacter onAdded={() => void loadHome()} /> : null}
              </>
            ) : <AddCharacter onAdded={() => void loadHome()} />}
          </section>
          <aside class="panel panel-upgrades">
            <h2>Upgrades</h2>
            {detail && upgrades ? <UpgradePanel detail={detail} list={upgrades} items={upgradeItems} gearItems={items} sets={sets} settings={settings} profile={profile} readOnly={readOnly} mobile={mobile} onOpen={openUpgrade} onCloseSoon={scheduleClose} onChange={setUpgrades} onEquip={() => void openCharacter(detail.id)} /> : <p>Add a character to start an upgrade list.</p>}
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
            <TooltipView model={tooltip} mobile={mobile} onClose={closeTooltip} tipRef={tipRef} x={tipPos.x} y={tipPos.y} />
          </div>
        </>
      ) : null}
      <footer class="credit" style={{ padding: "12px 16px" }}>Item data from <a href="https://www.wowhead.com/forever">Wowhead</a> and <a href="https://worldofwarcraft.blizzard.com">Blizzard</a>.</footer>
    </div>
  );

  async function refresh() {
    if (!detail) return;
    const result = await api<{ character: CharacterDetail; refreshed: boolean; warnings: string[] }>(`/api/characters/${detail.id}/refresh`, { method: "POST", body: JSON.stringify({ revision: detail.revision }) });
    setMessage(result.refreshed ? "Character refreshed." : result.warnings.join(" "));
    await openCharacter(detail.id, { ...settings, autoRefreshOnOpen: false });
  }

  async function viewFriendSpace(spaceId: string) {
    const data = await api<{ characters: { character: CharacterDetail; items: Record<string, ItemDef>; sets: ItemSet[]; upgrades: UpgradeList }[]; readOnly: boolean }>(`/api/admin/spaces/${spaceId}`);
    const first = data.characters[0];
    setView("armory");
    setReadOnly(true);
    if (!first) {
      setDetail(null);
      setUpgrades(null);
      setMessage("That space has no characters.");
      return;
    }
    const loaded: Record<string, ItemDef> = {};
    for (const entry of first.upgrades.entries) {
      const item = first.items[String(entry.itemId)] ?? (await api<{ item: ItemDef }>(`/api/items/${entry.itemId}`)).item;
      loaded[String(entry.itemId)] = item;
    }
    setSelected(first.character.id);
    setDetail(first.character);
    setItems(first.items);
    setSets(first.sets);
    setUpgrades(first.upgrades);
    setUpgradeItems(loaded);
    setMessage("Read-only view of a friend space.");
  }
}

function CharacterHeader(props: { detail: CharacterDetail; readOnly: boolean; onRefresh: () => void; onRenamed: () => void; onDeleted: () => void }) {
  const c = props.detail.character;
  const split = c.talents.map((talent) => talent.points).join("/");
  const specName = c.talents.find((talent) => talent.specId === props.detail.specId)?.name ?? props.detail.specId;
  const [name, setName] = useState(props.detail.displayName);
  return (
    <section class="header-card">
      <h1>{props.detail.displayName}</h1>
      <p>Level {c.level} {c.gender} {c.race} <span style={{ color: "#c4b5fd" }}>{c.className}</span> · {specName} {split}</p>
      <p>{c.faction} · {c.region.toUpperCase()} {c.rulesetName ?? c.ruleset} · {c.guild}</p>
      <p>Source {props.detail.snapshot.source} · refreshed {new Date(props.detail.snapshot.capturedAt).toLocaleString()}</p>
      {!props.readOnly ? (
        <div class="character-tools">
          <button type="button" onClick={props.onRefresh}>Refresh</button>
          <label>Rename<input value={name} onInput={(event) => setName((event.target as HTMLInputElement).value)} /></label>
          <button type="button" onClick={() => void api(`/api/characters/${props.detail.id}`, { method: "PATCH", body: JSON.stringify({ revision: props.detail.revision, displayName: name }) }).then(props.onRenamed)}>Save name</button>
          <button type="button" onClick={() => { if (confirm("Delete this character?")) void api(`/api/characters/${props.detail.id}`, { method: "DELETE", body: JSON.stringify({ revision: props.detail.revision }) }).then(props.onDeleted); }}>Delete character</button>
        </div>
      ) : null}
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
  readOnly: boolean;
  mobile: boolean;
  onOpen: (itemId: number, entryId: string, anchor: HTMLElement) => void;
  onCloseSoon: () => void;
  onChange: (list: UpgradeList) => void;
  onEquip: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [slotFilter, setSlotFilter] = useState("");
  const [dungeonFilter, setDungeonFilter] = useState("");
  const [tierFilter, setTierFilter] = useState("");
  const [sortScore, setSortScore] = useState(false);
  const [tierName, setTierName] = useState("");
  const tiers = [...props.list.tiers].sort((a, b) => a.order - b.order);
  async function patch(entryId: string, body: Record<string, unknown>) {
    const previous = props.list;
    try {
      const result = await api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/entries/${entryId}`, { method: "PATCH", body: JSON.stringify({ revision: props.list.revision, patch: body }) });
      props.onChange(result.list);
    } catch (error) {
      props.onChange(previous);
      alert(error instanceof ApiError ? error.message : "Save failed");
      if (error instanceof ApiError && error.status === 409) location.reload();
    }
  }
  async function move(entryId: string, direction: -1 | 1) {
    const entry = props.list.entries.find((row) => row.id === entryId);
    if (!entry) return;
    const siblings = props.list.entries.filter((row) => row.tierId === entry.tierId).sort((a, b) => a.rank - b.rank);
    const index = siblings.findIndex((row) => row.id === entryId);
    const swap = siblings[index + direction];
    if (!swap) return;
    const entries = props.list.entries.map((row) => {
      if (row.id === entry.id) return { id: row.id, tierId: row.tierId, rank: swap.rank };
      if (row.id === swap.id) return { id: row.id, tierId: row.tierId, rank: entry.rank };
      return { id: row.id, tierId: row.tierId, rank: row.rank };
    });
    const result = await api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/order`, { method: "PUT", body: JSON.stringify({ revision: props.list.revision, tiers: props.list.tiers, entries }) });
    props.onChange(result.list);
  }
  async function addItem(raw: string) {
    const found = await api<{ items: { id: number; allowedSlots: string[] }[] }>(`/api/items/search?q=${encodeURIComponent(raw)}`);
    const item = found.items[0];
    if (!item) return;
    const added = await api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/entries`, { method: "POST", body: JSON.stringify({ revision: props.list.revision, entry: { itemId: item.id, tierId: props.list.tiers[0]?.id, slot: item.allowedSlots[0] ?? "head", source: { type: "manual", name: "Manual", url: null } } }) });
    props.onChange(added.list);
    setQuery("");
  }
  return (
    <div>
      {!props.readOnly ? <button type="button" onClick={() => setEditing((value) => !value)}>{editing ? "Done editing" : "Edit list"}</button> : null}
      <div class="filters">
        <label>Slot<select value={slotFilter} onChange={(event) => setSlotFilter((event.target as HTMLSelectElement).value)}><option value="">All</option>{CANONICAL_SLOTS.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></label>
        <label>Dungeon<input value={dungeonFilter} onInput={(event) => setDungeonFilter((event.target as HTMLInputElement).value)} /></label>
        <label>Tier<select value={tierFilter} onChange={(event) => setTierFilter((event.target as HTMLSelectElement).value)}><option value="">All</option>{tiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.label}</option>)}</select></label>
        <label class="sort-score"><input type="checkbox" checked={sortScore} onChange={(event) => setSortScore((event.target as HTMLInputElement).checked)} /> Sort by score</label>
      </div>
      {props.list.entries.length === 0 ? <p>No upgrades yet. Add an item by ID, URL, or name.</p> : null}
      {tiers.filter((tier) => !tierFilter || tier.id === tierFilter).map((tier) => {
        const entries = props.list.entries.filter((entry) => entry.tierId === tier.id)
          .filter((entry) => (props.settings.showObtained || !entry.obtained) && (props.settings.showHidden || !entry.hidden))
          .filter((entry) => !slotFilter || entry.slot === slotFilter || entry.slot.startsWith(slotFilter))
          .filter((entry) => !dungeonFilter || (entry.dungeonName ?? "").toLowerCase().includes(dungeonFilter.toLowerCase()));
        const scored = entries.map((entry) => {
          const item = props.items[String(entry.itemId)];
          const comparison = item ? compare(item, { gear: props.detail.gear, items: { ...props.gearItems, ...props.items }, sets: props.sets, weights: props.profile.weights, classId: props.detail.classId, level: props.detail.level, faction: props.detail.character.faction, options: { includeSets: Boolean(props.settings.includeSetBonuses), includeEnchants: Boolean(props.settings.includeEnchants) }, compareSlot: entry.compareSlot, pairedItemId: entry.pairedItemId }) : null;
          return { entry, comparison };
        });
        if (sortScore) scored.sort((a, b) => (b.comparison?.scoreDelta ?? 0) - (a.comparison?.scoreDelta ?? 0));
        else scored.sort((a, b) => a.entry.rank - b.entry.rank);
        const groups = new Map<string, typeof scored>();
        for (const row of scored) {
          const key = row.entry.dungeonName || "Other";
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
              const next = props.list.tiers.map((item) => item.id === tier.id ? { ...item, label } : item);
              const entriesOrder = props.list.entries.map((entry) => ({ id: entry.id, tierId: entry.tierId, rank: entry.rank }));
              void api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/order`, { method: "PUT", body: JSON.stringify({ revision: props.list.revision, tiers: next, entries: entriesOrder }) }).then((result) => props.onChange(result.list));
            }}>Rename tier</button> : null}
            {ordered.map(([dungeon, rows]) => (
              <div key={dungeon}>
                <h4>{dungeon}</h4>
                {rows.map(({ entry, comparison }) => {
                  const item = props.items[String(entry.itemId)];
                  const equipped = CANONICAL_SLOTS.some((slot) => props.detail.gear[slot]?.itemId === entry.itemId);
                  return (
                    <article class="upgrade" key={entry.id} draggable={editing} onDragStart={(event) => event.dataTransfer?.setData("text/plain", entry.id)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                      event.preventDefault();
                      const dragged = event.dataTransfer?.getData("text/plain");
                      if (!dragged || dragged === entry.id) return;
                      void move(dragged, entry.rank < (props.list.entries.find((row) => row.id === dragged)?.rank ?? 0) ? -1 : 1);
                    }}>
                      <span>{entry.rank}</span>
                      <button type="button" class="slot" aria-label={`${item?.name ?? entry.itemId}`} onMouseEnter={(event) => props.onOpen(entry.itemId, entry.id, event.currentTarget)} onMouseLeave={props.onCloseSoon} onFocus={(event) => { if (!props.mobile) props.onOpen(entry.itemId, entry.id, event.currentTarget); }} onClick={(event) => props.onOpen(entry.itemId, entry.id, event.currentTarget)}>
                        <img src={item ? `/icons/${item.icon}.jpg` : "/icons/placeholder.svg"} alt="" style={{ borderColor: qualityBorder(item?.quality) }} onError={(event) => { (event.currentTarget as HTMLImageElement).src = "/icons/placeholder.svg"; }} />
                      </button>
                      <div>
                        <strong style={{ color: qualityText(item?.quality) }}>{item?.name ?? entry.itemId}</strong>
                        <div>{entry.slot} · {entry.dungeonName} · {entry.source.name}{equipped ? " · Equipped" : ""}</div>
                        {entry.note ? <div>{entry.note}</div> : null}
                        {comparison && props.settings.showStatDeltas !== false ? <div>{Object.entries(comparison.deltas).slice(0, 6).map(([key, value]) => <span key={key} class={value > 0 ? "delta-pos" : "delta-neg"}>{value > 0 ? "+" : "−"}{Math.abs(value)} {statLabel(key)} </span>)}</div> : null}
                        {comparison && props.settings.showScoreDeltas !== false ? <div>Score {comparison.scoreDelta > 0 ? "+" : "−"}{Math.abs(comparison.scoreDelta)}</div> : null}
                        {comparison?.setDelta && Object.keys(comparison.setDelta).length ? <div>Set bonus change: {Object.entries(comparison.setDelta).map(([key, value]) => `${value > 0 ? "+" : "−"}${Math.abs(value)} ${statLabel(key)}`).join(", ")}</div> : null}
                        {entry.slot === "finger" || entry.slot === "finger1" || entry.slot === "finger2" ? (
                          <label>Compare slot
                            <select value={entry.compareSlot ?? comparison?.compareSlot ?? ""} onChange={(event) => void patch(entry.id, { compareSlot: (event.target as HTMLSelectElement).value })}>
                              <option value="finger1">Finger 1</option>
                              <option value="finger2">Finger 2</option>
                            </select>
                          </label>
                        ) : null}
                        {editing ? (
                          <div>
                            <button type="button" onClick={() => void move(entry.id, -1)}>Move up</button>
                            <button type="button" onClick={() => void move(entry.id, 1)}>Move down</button>
                            <label>Tier<select value={entry.tierId} onChange={(event) => void patch(entry.id, { tierId: (event.target as HTMLSelectElement).value })}>{tiers.map((itemTier) => <option key={itemTier.id} value={itemTier.id}>{itemTier.label}</option>)}</select></label>
                            <label>Source<input defaultValue={entry.source.name} onBlur={(event) => void patch(entry.id, { source: { ...entry.source, name: (event.target as HTMLInputElement).value } })} /></label>
                            <label>Note<input defaultValue={entry.note} onBlur={(event) => void patch(entry.id, { note: (event.target as HTMLInputElement).value })} /></label>
                            <label>Paired item ID<input defaultValue={entry.pairedItemId ?? ""} onBlur={(event) => void patch(entry.id, { pairedItemId: Number((event.target as HTMLInputElement).value) || null })} /></label>
                            <label><input type="checkbox" checked={entry.obtained} onChange={(event) => void patch(entry.id, { obtained: (event.target as HTMLInputElement).checked })} /> Obtained</label>
                            <label><input type="checkbox" checked={entry.hidden} onChange={(event) => void patch(entry.id, { hidden: (event.target as HTMLInputElement).checked })} /> Hidden</label>
                            <button type="button" onClick={() => {
                              if (!item || !comparison) return;
                              if (!confirm(`Equip ${item.name}? ${comparison.notes.join(" ")}`)) return;
                              const gear: GearMap = { ...props.detail.gear };
                              for (const slot of comparison.replacedSlots) gear[slot] = null;
                              const place = comparison.candidateSlots[0];
                              if (place) gear[place] = { itemId: item.id, displayName: item.name, variant: entry.variant, enchantments: [], durability: null, instanceOverrides: null };
                              void api(`/api/characters/${props.detail.id}/gear`, { method: "PUT", body: JSON.stringify({ revision: props.detail.revision, gear }) }).then(props.onEquip);
                            }}>Equip</button>
                            <button type="button" onClick={() => void api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/entries/${entry.id}`, { method: "DELETE", body: JSON.stringify({ revision: props.list.revision }) }).then((result) => props.onChange(result.list))}>Delete</button>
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
        <form onSubmit={(event) => { event.preventDefault(); void addItem(query); }}>
          <label>Add item by ID, URL, or name<input value={query} onInput={(event) => setQuery((event.target as HTMLInputElement).value)} /></label>
          <button type="submit">Add item</button>
          <label>New tier<input value={tierName} onInput={(event) => setTierName((event.target as HTMLInputElement).value)} /></label>
          <button type="button" onClick={() => {
            if (!tierName.trim()) return;
            const tiersNext = [...props.list.tiers, { id: `tier-${Date.now()}`, label: tierName.trim(), order: props.list.tiers.length + 1 }];
            const entriesOrder = props.list.entries.map((entry) => ({ id: entry.id, tierId: entry.tierId, rank: entry.rank }));
            void api<{ list: UpgradeList }>(`/api/characters/${props.detail.id}/upgrades/order`, { method: "PUT", body: JSON.stringify({ revision: props.list.revision, tiers: tiersNext, entries: entriesOrder }) }).then((result) => { props.onChange(result.list); setTierName(""); });
          }}>Create tier</button>
        </form>
      ) : null}
    </div>
  );
}

function AddCharacter(props: { onAdded: () => void }) {
  const [name, setName] = useState("");
  const [region, setRegion] = useState("us");
  const [ruleset, setRuleset] = useState("");
  const [preview, setPreview] = useState<{ displayName: string; ruleset: string | null; level: number; className: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const payload = () => name.includes("worldofwarcraft.blizzard.com") ? { url: name, name, region, ruleset: ruleset || undefined } : { name, region, ruleset: ruleset || undefined };
  return (
    <form class="stack" onSubmit={(event) => {
      event.preventDefault();
      setError(null);
      void api<{ character: { displayName: string; ruleset: string | null; level: number; className: string }; warnings: string[] }>("/api/characters/lookup", { method: "POST", body: JSON.stringify(payload()) })
        .then((result) => setPreview(result.character))
        .catch((err) => setError(err instanceof Error ? err.message : "Lookup failed"));
    }}>
      <h2>Add character</h2>
      <label>Name or armory URL<input value={name} onInput={(event) => setName((event.target as HTMLInputElement).value)} /></label>
      <label>Region<select value={region} onChange={(event) => setRegion((event.target as HTMLSelectElement).value)}><option value="us">US</option><option value="eu">EU</option><option value="kr">KR</option><option value="tw">TW</option></select></label>
      <label>Ruleset<input value={ruleset} onInput={(event) => setRuleset((event.target as HTMLInputElement).value)} /></label>
      <button type="submit">Preview</button>
      {error ? <p role="alert">{error}</p> : null}
      {preview ? <p>{preview.displayName} · level {preview.level} {preview.className} · {preview.ruleset ?? "ruleset unknown"}</p> : null}
      {preview ? <button type="button" onClick={() => {
        const mismatch = Boolean(ruleset && preview.ruleset && ruleset.toLowerCase() !== preview.ruleset);
        if (mismatch && !confirm("Ruleset does not match. Save anyway?")) return;
        void api("/api/characters", { method: "POST", body: JSON.stringify({ ...payload(), confirmRuleset: mismatch }) }).then(props.onAdded).catch((err) => setError(err instanceof Error ? err.message : "Save failed"));
      }}>Save character</button> : null}
    </form>
  );
}

function SuffixEditor(props: { detail: CharacterDetail; onSaved: () => void }) {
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
      void api(`/api/characters/${props.detail.id}/gear`, { method: "PUT", body: JSON.stringify({ revision: props.detail.revision, gear }) }).then(props.onSaved);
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
  revision: number;
  site: Record<string, string | number | boolean>;
  siteRevision: number;
  admin: boolean;
  profiles: StatProfile[];
  characters: CharacterSummary[];
  charSettings: { revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string };
  characterId: string;
  detail: CharacterDetail | null;
  onSaved: (settings: Record<string, string | number | boolean>, revision: number) => void;
  onSite: (settings: Record<string, string | number | boolean>, revision: number) => void;
  onChar: (value: { revision: number; statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference: string }) => void;
  onCharEdit: () => void;
  onSaveWeights: (weights: Record<string, number>) => Promise<void>;
  onReload: () => void;
  onRefresh: () => void;
  onViewSpace: (spaceId: string) => void;
}) {
  const sections = ["basic", "advanced"] as const;
  const [snapshots, setSnapshots] = useState<{ id: string; source: string; capturedAt: string }[]>([]);
  const [spaces, setSpaces] = useState<{ id: string; name: string; characterCount: number }[]>([]);
  const [refreshIds, setRefreshIds] = useState("");
  const [catalogText, setCatalogText] = useState("");
  const characterReady = Boolean(props.characterId && props.detail && props.detail.id === props.characterId);
  const savedWeights = useMemo(() => ({
    ...resolveProfile(props.detail?.classId ?? "generic", props.detail?.specId ?? "generic", props.charSettings.weightOverrides, props.charSettings.statProfileId, props.profiles.length ? props.profiles : listProfiles()).weights,
    ...props.charSettings.weightOverrides,
  }), [props.detail?.classId, props.detail?.specId, props.charSettings.statProfileId, props.charSettings.weightOverrides, props.charSettings.revision]);
  useEffect(() => {
    if (!props.characterId) return;
    void api<{ snapshots: { id: string; source: string; capturedAt: string }[] }>(`/api/characters/${props.characterId}/snapshots`).then((result) => setSnapshots(result.snapshots)).catch(() => undefined);
  }, [props.characterId]);
  function saveUser(key: string, value: string | number | boolean) {
    void api<{ settings: Record<string, string | number | boolean>; revision: number }>("/api/settings", { method: "PATCH", body: JSON.stringify({ revision: props.revision, patch: { [key]: value } }) }).then((result) => props.onSaved(result.settings, result.revision));
  }
  return (
    <section class="settings stack">
      <h1>Settings</h1>
      {sections.map((section) => (
        <fieldset key={section}>
          <legend>{section === "basic" ? "Basic" : "Advanced"}</legend>
          {props.schema.filter((entry) => entry.section === section && entry.scope !== "site" && entry.scope !== "character").map((entry) => (
            entry.key === "defaultCharacterId" ? (
              <label key={entry.key}>{entry.label}
                <select value={String(props.settings.defaultCharacterId ?? "")} onChange={(event) => saveUser("defaultCharacterId", (event.target as HTMLSelectElement).value)}>
                  <option value="">First character</option>
                  {props.characters.map((character) => <option key={character.id} value={character.id}>{character.displayName}</option>)}
                </select>
              </label>
            ) : <SettingControl key={entry.key} entry={entry} value={props.settings[entry.key]} onChange={(value) => saveUser(entry.key, value)} />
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
          if (!characterReady) return;
          const statProfileId = (event.target as HTMLSelectElement).value || null;
          props.onCharEdit();
          void api<{ revision: number }>(`/api/characters/${props.characterId}/settings`, { method: "PATCH", body: JSON.stringify({ revision: props.charSettings.revision, statProfileId }) }).then((result) => props.onChar({ ...props.charSettings, revision: result.revision, statProfileId }));
        }}>
          <option value="">Spec default</option>
          {props.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}{profile.startingDefault ? " (starting default)" : ""}</option>)}
        </select>
      </label>
      {props.schema.filter((entry) => entry.scope === "character").map((entry) => (
        <SettingControl key={entry.key} entry={entry} value={props.charSettings.comparisonPreference} disabled={!characterReady} onChange={(value) => {
          if (!characterReady) return;
          props.onCharEdit();
          void api<{ revision: number }>(`/api/characters/${props.characterId}/settings`, { method: "PATCH", body: JSON.stringify({ revision: props.charSettings.revision, settings: { comparisonPreference: value } }) }).then((result) => props.onChar({ ...props.charSettings, revision: result.revision, comparisonPreference: String(value) }));
        }} />
      ))}
      <WeightEditor weights={savedWeights} syncKey={`${props.characterId}:${props.charSettings.revision}`} disabled={!characterReady} onEdit={props.onCharEdit} onSave={(weightOverrides) => props.onSaveWeights(weightOverrides)} />
      <label>Copy weights to
        <select disabled={!characterReady} onChange={(event) => {
          const target = (event.target as HTMLSelectElement).value;
          if (!target || !characterReady) return;
          void api<{ revision: number }>(`/api/characters/${target}/settings`).then((current) => api(`/api/characters/${target}/settings`, { method: "PATCH", body: JSON.stringify({ revision: current.revision, weightOverrides: props.charSettings.weightOverrides, statProfileId: props.charSettings.statProfileId }) }));
        }}>
          <option value="">Choose a character</option>
          {props.characters.filter((character) => character.id !== props.characterId).map((character) => <option key={character.id} value={character.id}>{character.displayName}</option>)}
        </select>
      </label>
      <button type="button" disabled={!characterReady} onClick={props.onRefresh}>Refresh now</button>
      <button type="button" disabled={!characterReady} onClick={() => void api<{ settings: Record<string, string | number | boolean>; revision: number }>("/api/settings/reset", { method: "POST", body: JSON.stringify({ revision: props.revision, scope: "user" }) }).then(async (result) => {
        props.onSaved(result.settings, result.revision);
        const cset = await api<{ settings: { statProfileId: string | null; weightOverrides: Record<string, number>; comparisonPreference?: string }; revision: number }>(`/api/characters/${props.characterId}/settings`);
        props.onChar({
          revision: cset.revision,
          statProfileId: cset.settings.statProfileId,
          weightOverrides: cset.settings.weightOverrides ?? {},
          comparisonPreference: cset.settings.comparisonPreference ?? "auto",
        });
      })}>Reset settings</button>
      <button type="button" disabled={!characterReady} onClick={() => void fetch(`/api/characters/${props.characterId}/export`, { credentials: "same-origin" }).then((response) => response.json()).then((data) => download("character-export.json", data))}>Export character</button>
      <button type="button" onClick={() => void fetch("/api/export", { credentials: "same-origin" }).then((response) => response.json()).then((data) => download("space-export.json", data))}>Export space</button>
      {characterReady ? <ImportBox characterId={props.characterId} revision={props.detail?.revision ?? 1} onDone={props.onReload} /> : <p>Character settings load after the character is ready.</p>}
      <section>
        <h2>Snapshots</h2>
        <ul>
          {snapshots.map((snapshot) => (
            <li key={snapshot.id}>{snapshot.source} · {new Date(snapshot.capturedAt).toLocaleString()} <button type="button" onClick={() => props.detail && void api(`/api/characters/${props.detail.id}/snapshots/${snapshot.id}/restore`, { method: "POST", body: JSON.stringify({ revision: props.detail.revision }) }).then(props.onReload)}>Restore</button></li>
          ))}
        </ul>
      </section>
      {props.admin ? (
        <fieldset>
          <legend>Admin</legend>
          {props.schema.filter((entry) => entry.scope === "site").map((entry) => (
            <SettingControl key={entry.key} entry={entry} value={props.site[entry.key]} onChange={(value) => {
              void api<{ settings: Record<string, string | number | boolean>; revision: number }>("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ revision: props.siteRevision, patch: { [entry.key]: value } }) }).then((result) => props.onSite(result.settings, result.revision));
            }} />
          ))}
          <label>Refresh item IDs<input value={refreshIds} onInput={(event) => setRefreshIds((event.target as HTMLInputElement).value)} /></label>
          <button type="button" onClick={() => void api("/api/admin/items/refresh", { method: "POST", body: JSON.stringify({ itemIds: refreshIds.split(/[,\s]+/).map(Number).filter(Boolean) }) })}>Refresh shared items</button>
          <label>Catalog JSON<textarea value={catalogText} onInput={(event) => setCatalogText((event.target as HTMLTextAreaElement).value)} /></label>
          <button type="button" onClick={() => {
            const parsed = JSON.parse(catalogText || "{}") as { dungeons?: unknown[]; drops?: unknown[] };
            if (!confirm(`Save catalog with ${parsed.dungeons?.length ?? 0} dungeons and ${parsed.drops?.length ?? 0} drops?`)) return;
            void api("/api/admin/catalog", { method: "PUT", body: JSON.stringify(parsed) });
          }}>Save catalog</button>
          <button type="button" onClick={() => void api<{ spaces: { id: string; name: string; characterCount: number }[] }>("/api/admin/spaces").then((result) => setSpaces(result.spaces)).catch((error) => alert(error instanceof Error ? error.message : "Friend spaces are hidden"))}>List friend spaces</button>
          <ul>{spaces.map((space) => <li key={space.id}>{space.name} · {space.characterCount} <button type="button" onClick={() => props.onViewSpace(space.id)}>View read-only</button></li>)}</ul>
        </fieldset>
      ) : null}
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

function WeightEditor(props: { weights: Record<string, number>; syncKey: string; disabled?: boolean; onEdit?: () => void; onSave: (weights: Record<string, number>) => Promise<void> }) {
  const [weights, setWeights] = useState(props.weights);
  const dirty = useRef(false);
  useEffect(() => {
    if (dirty.current) return;
    setWeights(props.weights);
  }, [props.syncKey, props.weights]);
  return (
    <fieldset disabled={props.disabled}>
      <legend>Stat weights</legend>
      {statsConfig.stats.map((stat) => (
        <label key={stat.id}>{stat.label}
          <input type="number" step="0.01" disabled={props.disabled} value={String(weights[stat.id] ?? 0)} onInput={(event) => {
            dirty.current = true;
            props.onEdit?.();
            setWeights({ ...weights, [stat.id]: Number((event.target as HTMLInputElement).value) });
          }} />
        </label>
      ))}
      <button type="button" disabled={props.disabled} onClick={() => {
        dirty.current = false;
        void props.onSave(weights);
      }}>Save weights</button>
    </fieldset>
  );
}

function ImportBox(props: { characterId: string; revision: number; onDone: () => void }) {
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<string>("");
  const [ready, setReady] = useState(false);
  const format = content.trim().startsWith("{") ? "json" : "ids";
  return (
    <div>
      <label>Import JSON or item IDs<textarea value={content} onInput={(event) => { setContent((event.target as HTMLTextAreaElement).value); setReady(false); }} /></label>
      <button type="button" onClick={() => void api<{ warnings: string[]; errors: { message: string }[]; detectedSlots: string[] }>("/api/import/preview", { method: "POST", body: JSON.stringify({ characterId: props.characterId, format, content }) }).then((result) => { setPreview(`${result.detectedSlots.join(", ")} ${result.warnings.join("; ")} ${result.errors.map((error) => error.message).join("; ")}`); setReady(result.errors.length === 0); })}>Preview import</button>
      <button type="button" disabled={!ready} onClick={() => {
        if (!confirm("Replace this character's gear with the preview?")) return;
        void api("/api/import/commit", { method: "POST", body: JSON.stringify({ characterId: props.characterId, revision: props.revision, format, content, confirmIncompatible: true }) }).then(props.onDone);
      }}>Save import</button>
      {preview ? <p>{preview}</p> : null}
    </div>
  );
}

function AdminKeys() {
  const [keys, setKeys] = useState<{ id: string; label: string; role: string; status: string }[]>([]);
  const [label, setLabel] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  async function reload() {
    const data = await api<{ keys: { id: string; label: string; role: string; status: string }[] }>("/api/admin/keys");
    setKeys(data.keys);
  }
  useEffect(() => { void reload(); }, []);
  return (
    <section class="admin stack">
      <h1>Access keys</h1>
      <form onSubmit={(event) => {
        event.preventDefault();
        void api<{ secret: string }>("/api/admin/keys", { method: "POST", body: JSON.stringify({ label, expiresAt: expiresAt || null }) }).then((result) => {
          setSecret(result.secret);
          setLabel("");
          return reload();
        });
      }}>
        <label>Friend label<input value={label} onInput={(event) => setLabel((event.target as HTMLInputElement).value)} /></label>
        <label>Expiry<input type="datetime-local" value={expiresAt} onInput={(event) => setExpiresAt((event.target as HTMLInputElement).value)} /></label>
        <button type="submit">Create key</button>
      </form>
      {secret ? (
        <div role="dialog" aria-label="New access key">
          <p>Copy this key now. It will not be shown again.</p>
          <code>{secret}</code>
          <button type="button" onClick={() => void navigator.clipboard.writeText(secret)}>Copy key</button>
          <button type="button" onClick={() => void navigator.clipboard.writeText(`${location.origin}/#invite=${secret}`)}>Copy link</button>
          <button type="button" onClick={() => setSecret(null)}>Dismiss</button>
        </div>
      ) : null}
      <ul>
        {keys.map((key) => (
          <li key={key.id}>
            {key.label} · {key.role} · {key.status}
            {key.role === "admin" ? <span> Admin key is managed by the host secret.</span> : (
              <>
                <button type="button" onClick={() => {
                  const next = prompt("New label", key.label);
                  if (next) void api(`/api/admin/keys/${key.id}`, { method: "PATCH", body: JSON.stringify({ label: next }) }).then(reload);
                }}>Relabel</button>
                <button type="button" onClick={() => { if (confirm("Revoke this key?")) void api(`/api/admin/keys/${key.id}/revoke`, { method: "POST", body: "{}" }).then(reload); }}>Revoke</button>
                <button type="button" onClick={() => { if (confirm("Regenerate this key?")) void api<{ secret: string }>(`/api/admin/keys/${key.id}/regenerate`, { method: "POST", body: "{}" }).then((result) => { setSecret(result.secret); return reload(); }); }}>Regenerate</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
