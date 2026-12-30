import { useEffect, useState } from "preact/hooks";

export function Login(props: { onSubmit: (key: string) => Promise<void>; error: string | null }) {
  const [key, setKey] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const hash = window.location.hash;
    const match = hash.match(/invite=([^&]+)/);
    if (!match) return;
    try {
      setKey(decodeURIComponent(match[1]!));
    } catch {
      // Ignore a malformed invite fragment and leave the login form usable.
    }
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);
  return (
    <main class="login">
      <h1>WoW Forever Armory</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          setPending(true);
          void props.onSubmit(key.trim()).finally(() => setPending(false));
        }}
      >
        <label>
          Access key
          <input
            name="key"
            type="password"
            autocomplete="off"
            value={key}
            onInput={(event) => setKey((event.target as HTMLInputElement).value)}
          />
        </label>
        <button type="submit" disabled={pending}>Continue</button>
      </form>
      {props.error ? <p role="alert">{props.error}</p> : null}
      <p class="credit">Item data from <a href="https://www.wowhead.com/forever">Wowhead</a> and <a href="https://worldofwarcraft.blizzard.com">Blizzard</a>.</p>
    </main>
  );
}
