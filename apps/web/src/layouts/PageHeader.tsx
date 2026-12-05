import type { ReactNode } from 'react'

interface PageHeaderProps {
    title: string
    description?: string
    meta?: ReactNode
    actions?: ReactNode
}

export default function PageHeader({ title, description, meta, actions }: PageHeaderProps) {
    return (
        <header className="mf-edition-heading">
            <div>
                <div className="mf-edition-title"><h1>{title}</h1>{meta}</div>
                {description && <p className="mf-edition-deck">{description}</p>}
            </div>
            {actions && <div className="mf-edition-actions">{actions}</div>}
        </header>
    )
}
