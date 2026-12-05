import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** Keep the canvas in view on small screens, with the same actions available in place. */
export default function WorkspaceActions({ children, label }: { children: ReactNode; label?: string }) {
    const { t } = useTranslation('common')
    const [open, setOpen] = useState(false)
    const id = useId()
    return (
        <div className="mf-work-actions">
            <button className="mf-actions-toggle" type="button" aria-controls={id} aria-expanded={open}
                onClick={() => setOpen(!open)}>
                {label ?? t('action.tools')}<span aria-hidden="true" />
            </button>
            <div id={id} className="mf-actions-list" data-open={open}>{children}</div>
        </div>
    )
}
