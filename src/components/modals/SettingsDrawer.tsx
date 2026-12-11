"use client";

import { useSayaa } from "@/components/state/SayaaProvider";
import { t } from "@/lib/i18n";

export function SettingsDrawer() {
  const { settingsOpen, setSettingsOpen, settings, updateSettings, reload } = useSayaa();
  if (!settingsOpen) return null;
  const locale = settings.locale;
  return (
    <div className="overlay" role="presentation">
      <aside className="drawer" role="dialog" aria-labelledby="settings-title">
        <h2 id="settings-title">Settings</h2>
        <label>{t(locale, "language")}
          <select className="field" value={settings.locale} onChange={(event) => updateSettings({ locale: event.target.value === "hi" ? "hi" : "en" })}>
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
          </select>
        </label>
        <label>Safety PIN<input className="field" inputMode="numeric" maxLength={4} value={settings.safetyPin} onChange={(event) => updateSettings({ safetyPin: event.target.value.replace(/\D/g, "").slice(0, 4) })} /></label>
        <label>Duress PIN<input className="field" inputMode="numeric" maxLength={4} value={settings.duressPin} onChange={(event) => updateSettings({ duressPin: event.target.value.replace(/\D/g, "").slice(0, 4) })} /></label>
        <label>Covert phrase<input className="field" value={settings.covertPhrase} onChange={(event) => updateSettings({ covertPhrase: event.target.value })} /></label>
        <label>Fake-call name<input className="field" value={settings.callerName} onChange={(event) => updateSettings({ callerName: event.target.value })} /></label>
        <label>Callback number for guardians<input className="field" value={settings.callbackNumber} onChange={(event) => updateSettings({ callbackNumber: event.target.value })} placeholder="+91…" /></label>
        <p className="muted">{t(locale, "guardians")}</p>
        {settings.guardians.map((guardian, index) => (
          <div key={`${guardian.phone}-${index}`} className="thumb">
            <input className="field" value={guardian.name} placeholder={t(locale, "name")} onChange={(event) => {
              const next = settings.guardians.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item);
              updateSettings({ guardians: next });
            }} />
            <input className="field" value={guardian.phone} placeholder={t(locale, "phone")} onChange={(event) => {
              const next = settings.guardians.map((item, itemIndex) => itemIndex === index ? { ...item, phone: event.target.value } : item);
              updateSettings({ guardians: next });
            }} />
            <button className="ghost" type="button" onClick={() => updateSettings({ guardians: settings.guardians.filter((_, itemIndex) => itemIndex !== index) })}>{t(locale, "remove")}</button>
          </div>
        ))}
        {settings.guardians.length < 3 && (
          <button className="ghost" type="button" onClick={() => updateSettings({ guardians: [...settings.guardians, { name: "", phone: "" }] })}>{t(locale, "addGuardian")}</button>
        )}
        <label>{t(locale, "preferenceLabel")} <span className="mono">{settings.riskPreference}</span>
          <input className="slider" type="range" min={0} max={100} value={settings.riskPreference} onChange={(event) => updateSettings({ riskPreference: Number(event.target.value) })} />
        </label>
        <p className="muted">{t(locale, "settingsNote")}</p>
        <div className="thumb">
          <button className="primary" type="button" onClick={() => { setSettingsOpen(false); reload(); }}>{t(locale, "apply")}</button>
          <button className="ghost" type="button" onClick={() => setSettingsOpen(false)}>{t(locale, "close")}</button>
        </div>
      </aside>
    </div>
  );
}
