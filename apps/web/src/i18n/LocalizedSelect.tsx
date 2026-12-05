import { Select } from '@douyinfe/semi-ui'
import type { BasicSelectValue, SelectProps } from '@douyinfe/semi-ui/lib/es/select'
import { useTranslation } from 'react-i18next'

// Semi caches labels for JSX options by their keys. Refresh the picker, keeping
// its controlled value and the surrounding editor draft when the locale changes.
function LocalizedSelect<T = BasicSelectValue>(props: SelectProps<T>) {
    const { i18n } = useTranslation()
    return <Select<T> key={i18n.resolvedLanguage} {...props} />
}

LocalizedSelect.Option = Select.Option
LocalizedSelect.OptGroup = Select.OptGroup
export default LocalizedSelect
