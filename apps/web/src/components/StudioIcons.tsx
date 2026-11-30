import type { SVGProps } from 'react'

export type IconSize = number | 'small' | 'default' | 'large'

type IconProps = SVGProps<SVGSVGElement> & { size?: IconSize }

const NAMED_SIZE: Record<Exclude<IconSize, number>, number> = { small: 14, default: 16, large: 20 }

function baseProps(size: IconSize, props: SVGProps<SVGSVGElement>) {
    const px = typeof size === 'number' ? size : NAMED_SIZE[size]
    return {
        width: px,
        height: px,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        ...props,
    }
}

/** MangaForge mark: manga panel gutters inside a print crop border, one filled panel */
export function MangaForgeLogo({ size = 20, className }: { size?: number; className?: string }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
            <rect x="2.5" y="2.5" width="19" height="19" rx="2" stroke="currentColor" strokeWidth="1.6" />
            <line x1="2.5" y1="10.5" x2="21.5" y2="10.5" stroke="currentColor" strokeWidth="1.5" />
            <line x1="13" y1="10.5" x2="11" y2="21.5" stroke="currentColor" strokeWidth="1.5" />
            <rect x="4.5" y="4.5" width="5.5" height="4" rx="0.5" fill="var(--accent)" />
            <path d="M18.5 5.5H16.5M18.5 5.5V7.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
    )
}

export function IconChapters({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="3" y="3" width="14" height="14" rx="1.5" />
            <line x1="3" y1="8.5" x2="17" y2="8.5" />
            <line x1="10" y1="8.5" x2="10" y2="17" />
        </svg>
    )
}

export function IconGraph({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="5.5" cy="5.5" r="2.2" />
            <circle cx="14.5" cy="5.5" r="2.2" />
            <circle cx="10" cy="14.5" r="2.5" />
            <line x1="7.5" y1="6.4" x2="12.5" y2="6.4" />
            <line x1="6.7" y1="7.5" x2="8.8" y2="12.2" />
            <line x1="13.3" y1="7.5" x2="11.2" y2="12.2" />
        </svg>
    )
}

export function IconTimeline({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="3" y1="5.5" x2="13" y2="5.5" />
            <line x1="7" y1="10" x2="17" y2="10" />
            <line x1="4.5" y1="14.5" x2="11.5" y2="14.5" />
            <circle cx="13" cy="5.5" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="7" cy="10" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="11.5" cy="14.5" r="1.5" fill="currentColor" stroke="none" />
        </svg>
    )
}

export function IconResearch({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="9" cy="9" r="5.5" />
            <line x1="13.2" y1="13.2" x2="17" y2="17" />
            <line x1="6.8" y1="9" x2="11.2" y2="9" />
            <line x1="9" y1="6.8" x2="9" y2="11.2" />
        </svg>
    )
}

export function IconBook({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M3.5 4.2C3.5 3.5 4 3 4.7 3H9.5V16.5H4.7C4 16.5 3.5 16 3.5 15.3V4.2Z" />
            <path d="M16.5 4.2C16.5 3.5 16 3 15.3 3H10.5V16.5H15.3C16 16.5 16.5 16 16.5 15.3V4.2Z" />
        </svg>
    )
}

export function IconBranch({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="5.5" cy="4.5" r="2" />
            <circle cx="5.5" cy="15.5" r="2" />
            <circle cx="14.5" cy="8" r="2" />
            <line x1="5.5" y1="6.5" x2="5.5" y2="13.5" />
            <path d="M5.5 12C5.5 9.8 14.5 11.2 14.5 10" />
        </svg>
    )
}

export function IconAssets({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="3" y="3" width="6" height="6" rx="1" />
            <rect x="11" y="3" width="6" height="6" rx="1" />
            <rect x="3" y="11" width="6" height="6" rx="1" />
            <rect x="11" y="11" width="6" height="6" rx="1" />
        </svg>
    )
}

export function IconHome({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M3 9.2L10 3.2L17 9.2" />
            <path d="M5 8V16.5H15V8" />
        </svg>
    )
}

export function IconSidebarToggle({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
            <line x1="7" y1="3.5" x2="7" y2="16.5" />
        </svg>
    )
}

export function IconInspectorToggle({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
            <line x1="13" y1="3.5" x2="13" y2="16.5" />
        </svg>
    )
}

export function IconSun({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="10" cy="10" r="3.2" />
            <path d="M10 2.5V4.2M10 15.8V17.5M2.5 10H4.2M15.8 10H17.5M4.7 4.7L5.9 5.9M14.1 14.1L15.3 15.3M15.3 4.7L14.1 5.9M5.9 14.1L4.7 15.3" />
        </svg>
    )
}

export function IconMoon({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M15.8 12.2A6.5 6.5 0 0 1 7.8 4.2A6.5 6.5 0 1 0 15.8 12.2Z" />
        </svg>
    )
}

export function IconZoomIn({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="9" cy="9" r="5.5" />
            <line x1="13.2" y1="13.2" x2="16.8" y2="16.8" />
            <line x1="9" y1="6.5" x2="9" y2="11.5" />
            <line x1="6.5" y1="9" x2="11.5" y2="9" />
        </svg>
    )
}

export function IconZoomOut({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="9" cy="9" r="5.5" />
            <line x1="13.2" y1="13.2" x2="16.8" y2="16.8" />
            <line x1="6.5" y1="9" x2="11.5" y2="9" />
        </svg>
    )
}

export function IconFit({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M3.5 7V3.5H7M13 3.5H16.5V7M16.5 13V16.5H13M7 16.5H3.5V13" />
        </svg>
    )
}

export function IconLayers({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M10 3L17 6.8L10 10.6L3 6.8L10 3Z" />
            <path d="M3 10.2L10 14L17 10.2" />
            <path d="M3 13.5L10 17.3L17 13.5" />
        </svg>
    )
}

export function IconHistory({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M4 10A6 6 0 1 0 5.8 5.7" />
            <polyline points="4 3.5 4 6.8 7.3 6.8" />
            <polyline points="10 6.8 10 10.2 12.6 11.6" />
        </svg>
    )
}

export function IconSliders({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="3" y1="5.5" x2="17" y2="5.5" />
            <circle cx="7" cy="5.5" r="1.6" fill="var(--bg-panel)" />
            <line x1="3" y1="10" x2="17" y2="10" />
            <circle cx="13" cy="10" r="1.6" fill="var(--bg-panel)" />
            <line x1="3" y1="14.5" x2="17" y2="14.5" />
            <circle cx="8.5" cy="14.5" r="1.6" fill="var(--bg-panel)" />
        </svg>
    )
}

export function IconDownload({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M10 3V12.5" />
            <polyline points="6.5 9.2 10 12.8 13.5 9.2" />
            <path d="M3.5 15.5H16.5" />
        </svg>
    )
}

export function IconExternal({ size = 13, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M11.5 3.5H16.5V8.5" />
            <line x1="16.5" y1="3.5" x2="9.5" y2="10.5" />
            <path d="M14.5 11.5V15.5C14.5 16 14 16.5 13.5 16.5H4.5C4 16.5 3.5 16 3.5 15.5V6.5C3.5 6 4 5.5 4.5 5.5H8.5" />
        </svg>
    )
}

export function IconPlus({ size = 14, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="10" y1="4" x2="10" y2="16" />
            <line x1="4" y1="10" x2="16" y2="10" />
        </svg>
    )
}

export function IconImport({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M10 13V3.5" />
            <polyline points="6.8 6.8 10 3.5 13.2 6.8" />
            <path d="M3.5 12.5V15.5C3.5 16 4 16.5 4.5 16.5H15.5C16 16.5 16.5 16 16.5 15.5V12.5" />
        </svg>
    )
}

export function IconTelemetry({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <polyline points="2.5 11.5 6 11.5 8.2 5.5 11.5 14.5 13.8 9 17.5 9" />
        </svg>
    )
}

export function IconModelHub({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="5" y="5" width="10" height="10" rx="1.8" />
            <rect x="8" y="8" width="4" height="4" rx="0.6" />
            <line x1="7.5" y1="2.5" x2="7.5" y2="5" />
            <line x1="12.5" y1="2.5" x2="12.5" y2="5" />
            <line x1="7.5" y1="15" x2="7.5" y2="17.5" />
            <line x1="12.5" y1="15" x2="12.5" y2="17.5" />
            <line x1="2.5" y1="7.5" x2="5" y2="7.5" />
            <line x1="2.5" y1="12.5" x2="5" y2="12.5" />
            <line x1="15" y1="7.5" x2="17.5" y2="7.5" />
            <line x1="15" y1="12.5" x2="17.5" y2="12.5" />
        </svg>
    )
}

export function IconMenu({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="3" y1="5" x2="17" y2="5" />
            <line x1="3" y1="10" x2="17" y2="10" />
            <line x1="3" y1="15" x2="17" y2="15" />
        </svg>
    )
}

export function IconClose({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="4.5" y1="4.5" x2="15.5" y2="15.5" />
            <line x1="15.5" y1="4.5" x2="4.5" y2="15.5" />
        </svg>
    )
}

/** Warm paper: a circle half filled, the eye-comfort theme */
export function IconSepia({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="10" cy="10" r="6.5" />
            <path d="M10 3.5A6.5 6.5 0 0 1 10 16.5Z" fill="currentColor" stroke="none" />
        </svg>
    )
}

export function IconRefresh({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M16.5 10A6.5 6.5 0 1 1 14.4 5.2" />
            <polyline points="14.5 2.5 14.6 5.4 11.7 5.5" />
        </svg>
    )
}

export function IconArrowLeft({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="16.5" y1="10" x2="3.5" y2="10" />
            <polyline points="8.5 5 3.5 10 8.5 15" />
        </svg>
    )
}

export function IconArrowRight({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="3.5" y1="10" x2="16.5" y2="10" />
            <polyline points="11.5 5 16.5 10 11.5 15" />
        </svg>
    )
}

export function IconSearch({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <circle cx="9" cy="9" r="5.5" />
            <line x1="13.2" y1="13.2" x2="16.8" y2="16.8" />
        </svg>
    )
}

export function IconLink({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M8.5 11.5L11.5 8.5" />
            <path d="M9.8 6.2L11.6 4.4A3 3 0 0 1 15.8 8.6L14 10.4" />
            <path d="M10.2 13.8L8.4 15.6A3 3 0 0 1 4.2 11.4L6 9.6" />
        </svg>
    )
}

/** Forward: the continue-from-here arrow */
export function IconForward({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <line x1="3" y1="10" x2="13" y2="10" />
            <polyline points="10 5.5 14.5 10 10 14.5" />
            <line x1="16.5" y1="5" x2="16.5" y2="15" />
        </svg>
    )
}

export function IconEdit({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M12.5 4.5L15.5 7.5L7 16H4V13Z" />
            <path d="M11 6L14 9" />
        </svg>
    )
}

export function IconDelete({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M3.5 5.5H16.5" />
            <path d="M7.5 5.5V3.5H12.5V5.5" />
            <path d="M5 5.5L5.8 16.5H14.2L15 5.5" />
            <line x1="8.5" y1="8.5" x2="8.7" y2="13.5" />
            <line x1="11.5" y1="8.5" x2="11.3" y2="13.5" />
        </svg>
    )
}

export function IconBolt({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <path d="M11 2.5L4.5 11.5H9.5L9 17.5L15.5 8.5H10.5Z" />
        </svg>
    )
}

export function IconImage({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="3" y="3.5" width="14" height="13" rx="1.5" />
            <circle cx="7.2" cy="7.5" r="1.3" />
            <path d="M3.5 14L8 9.8L11 12.5L14 9.5L17 12.5" />
        </svg>
    )
}

/** Two panels merging into one: merge and fork */
export function IconCopy({ size = 15, ...props }: IconProps) {
    return (
        <svg aria-hidden="true" {...baseProps(size, props)}>
            <rect x="6.5" y="6.5" width="10" height="10" rx="1.5" />
            <path d="M13.5 4.5V4A1.5 1.5 0 0 0 12 2.5H4A1.5 1.5 0 0 0 2.5 4V12A1.5 1.5 0 0 0 4 13.5H4.5" />
        </svg>
    )
}
