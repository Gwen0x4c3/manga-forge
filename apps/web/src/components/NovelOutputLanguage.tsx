import { useId, useState } from 'react'
import { Input, Select } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'

import { normalizeNovelLanguage, novelLanguages } from '@/utils/novelLanguage'

export default function NovelOutputLanguage({ value, disabled = false, onChange }: {
    value: string
    disabled?: boolean
    onChange: (language: string) => void
}) {
    const { t } = useTranslation('novel')
    const labelId = useId()
    const [custom, setCustom] = useState(() => !novelLanguages.some((option) => option.value === value))
    return (
        <div className="space-y-2 min-w-0">
            <span id={labelId} className="block mf-label mb-2">{t('output.label')}</span>
            <Select
                aria-labelledby={labelId}
                value={custom ? 'custom' : value}
                disabled={disabled}
                style={{ width: '100%' }}
                optionList={[...novelLanguages, { value: 'custom', label: t('output.custom') }]}
                onChange={(selected) => {
                    const customSelected = selected === 'custom'
                    setCustom(customSelected)
                    onChange(customSelected ? '' : String(selected))
                }}
            />
            {custom && (
                <label className="block text-[12px] space-y-1">
                    <span className="block mf-label">{t('output.code')}</span>
                    <Input value={value} maxLength={35} placeholder={t('output.codePlaceholder')} disabled={disabled}
                        validateStatus={value && !normalizeNovelLanguage(value) ? 'error' : 'default'} onChange={onChange} />
                    {value && !normalizeNovelLanguage(value) && <span className="block text-[var(--semi-color-danger)]">{t('output.invalid')}</span>}
                </label>
            )}
        </div>
    )
}
