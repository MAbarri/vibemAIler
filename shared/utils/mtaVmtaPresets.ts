export interface MtaVmtaPreset {
  key: string
  label: string
  host: string
  port: number
}

// Well-known SMTP relay hosts for popular mailbox providers — used to
// autofill the "Add VMTA" relay form (host/port only; you still supply your
// own username + app-password). Not sourced from anywhere else — the
// reference iResponse project this MTA feature is otherwise modeled on only
// ever had free-text host/port/user/pass entry, no built-in provider list.
export const MTA_VMTA_RELAY_PRESETS: MtaVmtaPreset[] = [
  { key: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 587 },
  { key: 'seznam', label: 'Seznam', host: 'smtp.seznam.cz', port: 587 },
  { key: 'office365', label: 'Outlook / Office365', host: 'smtp.office365.com', port: 587 },
  { key: 'yahoo', label: 'Yahoo Mail', host: 'smtp.mail.yahoo.com', port: 587 },
  { key: 'icloud', label: 'iCloud Mail', host: 'smtp.mail.me.com', port: 587 },
  { key: 'zoho', label: 'Zoho Mail', host: 'smtp.zoho.com', port: 587 },
  { key: 'aol', label: 'AOL Mail', host: 'smtp.aol.com', port: 587 },
  { key: 'gmx', label: 'GMX', host: 'mail.gmx.com', port: 587 },
  { key: 'yandex', label: 'Yandex', host: 'smtp.yandex.com', port: 587 }
]

// Auto-created (as empty, needs-review placeholders) on every MTA server
// install/reinstall — see ensureDefaultVmtas() in mtaServerInstall.ts.
export const DEFAULT_AUTO_VMTA_PRESET_KEYS = ['gmail', 'seznam']

export function findMtaVmtaPreset(key: string): MtaVmtaPreset | undefined {
  return MTA_VMTA_RELAY_PRESETS.find(p => p.key === key)
}
