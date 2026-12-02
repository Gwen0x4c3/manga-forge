import { useState } from 'react'
import { Button, Input, Popconfirm } from '@douyinfe/semi-ui'
import { useTranslation, Trans } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import api from '@/services/api'
import i18n from '@/i18n'

const BROWSER_STATUS_LABELS = {
    ready: 'episode:browserStatus.ready', offline: 'episode:browserStatus.offline', login_required: 'episode:browserStatus.login_required', unpaired: 'episode:browserStatus.unpaired',
} as const

export const browserStatus = (status?: string | null) => i18n.t(BROWSER_STATUS_LABELS[(status || 'unpaired') as keyof typeof BROWSER_STATUS_LABELS])

export default function FlowBrowserPair({ providerId, status }: { providerId?: string; status?: string | null }) {
    const { t } = useTranslation('episode')
    const [copied, setCopied] = useState(false)
    const [token, setToken] = useState('')
    const [tokenCopied, setTokenCopied] = useState(false)
    const tokenUrl = `/flow/browsers/${providerId}/extension-token`
    const manage = { headers: { 'X-MangaForge-Manage': 'flow-extension' } }
    const access = useQuery({
        queryKey: ['flow-extension-access', providerId], enabled: !!providerId,
        queryFn: () => api.get<{ issued: boolean }>(tokenUrl),
    })
    const issue = useMutation({
        gcTime: 0, mutationFn: () => api.post<{ token: string }>(tokenUrl, {}, manage),
        onSuccess: data => { setToken(data.token); setTokenCopied(false); access.refetch() },
    })
    const revoke = useMutation({
        mutationFn: () => api.delete(tokenUrl, manage),
        onSuccess: () => { setToken(''); access.refetch() },
    })
    const [browser, setBrowser] = useState<'ego' | 'chrome'>('ego')
    const pairing = useMutation({
        mutationFn: () => api.post<{ code: string }>(`/flow/browsers/${providerId}/pair`),
        onSuccess: () => setCopied(false),
    })
    const link = pairing.data && `${window.location.origin}/api/v1/flow/browsers/${providerId}#${pairing.data.code}`
    return (
        <div className="space-y-2 rounded-[var(--radius-md)] bg-[var(--bg-elevated)] p-3 text-[13px]">
            <div className="flex flex-wrap items-baseline gap-x-3"><strong>{t('browserPair.title')}</strong>{providerId && <span className="text-[var(--text-secondary)]">{browserStatus(status)}</span>}</div>
            <p><a className="mf-link" href={'/api/v1/flow/extension.zip?server=' + encodeURIComponent(window.location.origin)} download>{t('browserPair.downloadZip')}</a>。
                <Trans ns="episode" i18nKey="browserPair.installHint" components={{ code: <code /> }} /></p>
            <p><Trans ns="episode" i18nKey="browserPair.fillHint" values={{ origin: window.location.origin }} components={{ code: <code /> }} /></p>
            <p><Trans ns="episode" i18nKey="browserPair.upgradeHint" components={{ code: <code /> }} /></p>
            {providerId ? <div className="flex flex-wrap gap-2">
                {access.data?.issued ? <>
                    <Popconfirm title={t('browserPair.replaceTitle')} content={t('browserPair.replaceContent')} onConfirm={() => issue.mutate()}>
                        <Button size="small" loading={issue.isPending}>{t('browserPair.replaceButton')}</Button>
                    </Popconfirm>
                    <Popconfirm title={t('browserPair.revokeTitle')} content={t('browserPair.revokeContent')} onConfirm={() => revoke.mutate()}>
                        <Button size="small" loading={revoke.isPending}>{t('browserPair.revokeButton')}</Button>
                    </Popconfirm>
                </> : <Button size="small" disabled={!access.data} loading={issue.isPending} onClick={() => issue.mutate()}>{t('browserPair.issueButton')}</Button>}
            </div> : <p>{t('browserPair.issueHint')}</p>}
            {token && <div className="space-y-2">
                <label className="mf-label block" htmlFor="flow-extension-token">{t('browserPair.tokenLabel')}</label>
                <Input id="flow-extension-token" readOnly value={token} onFocus={e => e.target.select()} />
                <Button size="small" onClick={async () => {
                    const field = document.querySelector<HTMLInputElement>('#flow-extension-token')
                    try { await navigator.clipboard.writeText(token); setTokenCopied(true) }
                    catch { field?.focus(); field?.select(); setTokenCopied(document.execCommand('copy')) }
                }}>{tokenCopied ? t('browserPair.copied') : t('browserPair.copyToken')}</Button>
            </div>}
            <details><summary className="cursor-pointer text-[var(--text-muted)]">{t('browserPair.otherMethods')}</summary>
            <div role="group" aria-label={t('browserPair.methodsAria')} className="mt-2 flex gap-4">
                <label><input type="radio" name="flow-browser" checked={browser === 'ego'}
                    onChange={() => setBrowser('ego')} /> {t('browserPair.ego')}</label>
                <label><input type="radio" name="flow-browser" checked={browser === 'chrome'}
                    onChange={() => setBrowser('chrome')} /> {t('browserPair.chrome')}</label>
            </div>
            {browser === 'ego' ? <>
                <p>{t('browserPair.egoHint')}</p>
                <pre className="m-0 overflow-auto select-all rounded-[var(--radius-sm)] bg-[var(--bg-panel)] p-2 font-mono text-[12px]">make flow-ego</pre>
                <p><Trans ns="episode" i18nKey="browserPair.egoProfile" components={{ code: <code /> }} /></p>
                <p><Trans ns="episode" i18nKey="browserPair.egoKeep" components={{ code: <code /> }} /></p>
            </> : <>
                <p>{t('browserPair.chromeHint')}</p>
                <a className="mf-link" href="/api/v1/flow/connector" download>{t('browserPair.downloadConnector')}</a>
                <pre className="m-0 overflow-auto select-all rounded-[var(--radius-sm)] bg-[var(--bg-panel)] p-2 font-mono text-[12px]">{'python -m pip install playwright\npython mangaforge_flow.py'}</pre>
            </>}
            {providerId ? <Button size="small" loading={pairing.isPending} onClick={() => pairing.mutate()}>
                {status && status !== 'unpaired' ? t('browserPair.pairAgain') : t('browserPair.pairOnce')}
            </Button> : <p>{t('browserPair.pairHint')}</p>}
            {link && <div className="space-y-2">
                <label className="mf-label block" htmlFor="flow-pair-link">{t('browserPair.pairLabel')}</label>
                <Input id="flow-pair-link" readOnly value={link} onFocus={e => e.target.select()} />
                {navigator.clipboard && <Button size="small" onClick={async () => {
                    try { await navigator.clipboard.writeText(link); setCopied(true) }
                    catch { document.querySelector<HTMLInputElement>('#flow-pair-link')?.select() }
                }}>{copied ? t('browserPair.copied') : t('browserPair.copyPair')}</Button>}
            </div>}
            </details>
        </div>
    )
}
