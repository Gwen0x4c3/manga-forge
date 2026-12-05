import { useTranslation } from 'react-i18next'

const types = ['all', 'manga', 'novel'] as const
export type ProjectFilter = typeof types[number]

export default function ProjectTypeFilter({ value, label, onChange }: {
    value: ProjectFilter
    label: string
    onChange: (value: ProjectFilter) => void
}) {
    const { t } = useTranslation('common')
    return <div className="mf-project-filters" role="group" aria-label={label}>
        {types.map(type => <button key={type} type="button" aria-pressed={value === type}
            onClick={() => onChange(type)}>{t(`project.filter.${type}`)}</button>)}
    </div>
}
