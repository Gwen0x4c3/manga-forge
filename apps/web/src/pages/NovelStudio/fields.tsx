import type { ReactNode } from 'react'

export const panelClass = 'rounded-md border border-[var(--border)] bg-[var(--bg-panel)] p-4'

export function Field({ label, labelId, children }: { label: string; labelId?: string; children: ReactNode }) {
    return (
        <label className="block min-w-0 space-y-1">
            <span id={labelId} className="block text-sm font-medium">{label}</span>
            {children}
        </label>
    )
}
