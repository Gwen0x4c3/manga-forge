import type { ReactNode } from 'react'

/** A labelled control; the label is the body face at the caption size */
export function Field({ label, labelId, className = '', children }: {
    label: string
    labelId?: string
    className?: string
    children: ReactNode
}) {
    return (
        <label className={`block min-w-0 space-y-1 ${className}`}>
            <span id={labelId} className="block mf-label">{label}</span>
            {children}
        </label>
    )
}

/** <summary> without the native marker; the <details> carries `group` so the Chevron turns when open */
export const summaryClass = 'flex items-center gap-2 list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none'

export function Chevron({ className = '' }: { className?: string }) {
    return (
        <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`shrink-0 group-open:rotate-90 ${className}`}
            aria-hidden="true"
        >
            <path d="M4.5 2.5 8.5 6 4.5 9.5" />
        </svg>
    )
}

/** Skeleton lines in the shape of a paragraph block */
export function TextSkeleton({ lines, className = '' }: { lines: number[]; className?: string }) {
    return (
        <div className={`space-y-2.5 ${className}`} aria-hidden="true">
            {lines.map((width, index) => (
                <div key={index} className="mf-skeleton h-4" style={{ width: `${width}%` }} />
            ))}
        </div>
    )
}
