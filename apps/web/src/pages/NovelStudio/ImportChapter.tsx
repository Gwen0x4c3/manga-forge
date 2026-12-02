import { useMemo, useRef, useState } from 'react'
import { Banner, Button, Input, InputNumber, Modal, RadioGroup, Select, TextArea, Toast } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { useMutation } from '@tanstack/react-query'
import { novelService, type NovelVolume } from '@/services/novel'
import { Field } from './fields'

const MAX_CHAPTER_BYTES = 16 * 1024 * 1024

function nextChapter(volume?: NovelVolume) {
    return (volume?.chapters.at(-1)?.number ?? 0) + 1
}

export default function ImportChapter({ projectId, volumes, initialVolume, onSaved }: {
    projectId: string
    volumes: NovelVolume[]
    initialVolume?: NovelVolume
    onSaved: (id: string) => Promise<void>
}) {
    const { t } = useTranslation('novel')
    const [visible, setVisible] = useState(false)
    const [target, setTarget] = useState(initialVolume?.id ?? 'new')
    const [newNumber, setNewNumber] = useState((volumes.at(-1)?.number ?? 0) + 1)
    const [volumeTitle, setVolumeTitle] = useState('')
    const [order, setOrder] = useState(nextChapter(initialVolume))
    const [title, setTitle] = useState('')
    const [album, setAlbum] = useState(false)
    const [text, setText] = useState('')
    const [file, setFile] = useState<File>()
    const fileInput = useRef<HTMLInputElement>(null)
    const volume = volumes.find((v) => v.id === target)
    const volumeNumber = target === 'new' ? newNumber : volume?.number
    const volumeTaken = target === 'new' && volumes.some((v) => v.number === newNumber)
    const source = useMemo(() => file ?? new Blob([text], { type: 'text/plain' }), [file, text])
    const tooLarge = !album && source.size > MAX_CHAPTER_BYTES
    const submit = useMutation({
        mutationFn: () => {
            const body = new FormData()
            body.set('title', title.trim())
            body.set('kind', album ? 'illustrations' : 'text')
            if (target === 'new' && volumeTitle.trim()) body.set('volume_title', volumeTitle.trim())
            if (!album) body.set('file', source, file?.name ?? 'chapter.txt')
            return novelService.importChapter(projectId, volumeNumber!, order, body)
        },
        onSuccess: async (chapter) => {
            Toast.success(album ? t('import.albumSaved') : t('import.chapterSaved'))
            await onSaved(chapter.id)
            setVisible(false)
        },
    })
    return (
        <>
            <Button theme="solid" size="small" onClick={() => {
                setTarget(initialVolume?.id ?? 'new')
                setOrder(nextChapter(initialVolume))
                setNewNumber((volumes.at(-1)?.number ?? 0) + 1)
                setVolumeTitle('')
                setTitle('')
                setText('')
                setFile(undefined)
                setAlbum(false)
                setVisible(true)
            }}>{t('import.button')}</Button>
            <Modal visible={visible} title={t('import.title')} width={620} okText={album ? t('import.saveAlbum') : t('import.saveChapter')}
                confirmLoading={submit.isPending}
                okButtonProps={{ disabled: !volumeNumber || volumeTaken || !order || !title.trim() || tooLarge
                    || (!album && !file && !text.trim()) }}
                onOk={() => { if (!submit.isPending) submit.mutate() }}
                onCancel={() => { if (!submit.isPending) setVisible(false) }}>
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        <Field label={t('import.volume')}>
                            <Select value={target} style={{ width: '100%' }}
                                optionList={[...volumes.map((v) => ({ value: v.id, label: t('volume.titled', { number: v.number, title: v.title }) })),
                                    { value: 'new', label: t('import.newVolume') }]}
                                onChange={(id) => {
                                    setTarget(String(id))
                                    setOrder(nextChapter(volumes.find((v) => v.id === id)))
                                }} />
                        </Field>
                        <Field label={t('import.order')}><InputNumber value={order || ''} min={1} max={2147483647} precision={0}
                            onChange={(v) => setOrder(Number(v))} style={{ width: '100%' }} /></Field>
                    </div>
                    {target === 'new' && (
                        <div className="grid grid-cols-2 gap-3">
                            <Field label={t('import.newVolumeNumber')}><InputNumber value={newNumber || ''} min={1} max={2147483647}
                                precision={0} onChange={(v) => setNewNumber(Number(v))} style={{ width: '100%' }} /></Field>
                            <Field label={t('import.volumeTitle')}><Input value={volumeTitle} onChange={setVolumeTitle} maxLength={255} /></Field>
                        </div>
                    )}
                    {volumeTaken && <Banner type="warning" description={t('import.volumeTaken')} closeIcon={null} />}
                    <RadioGroup type="button" aria-label={t('import.kindAria')} value={album ? 'illustrations' : 'text'}
                        options={[{ label: t('import.kindText'), value: 'text' }, { label: t('import.kindIllustrations'), value: 'illustrations' }]}
                        onChange={(e) => {
                            const isAlbum = e.target.value === 'illustrations'
                            setAlbum(isAlbum)
                            if (isAlbum) setFile(undefined)
                            if (isAlbum && !title) setTitle(t('import.defaultAlbumTitle'))
                            else if (!isAlbum && title === t('import.defaultAlbumTitle')) setTitle('')
                        }} />
                    <Field label={t('import.chapterTitle')}><Input value={title} onChange={setTitle} maxLength={255}
                        placeholder={album ? t('import.titlePlaceholderAlbum') : t('import.titlePlaceholder')} /></Field>
                    {album ? <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]">{t('import.albumHint')}</p> : <>
                        <Field label={t('import.body')}><TextArea value={text} onChange={setText} disabled={Boolean(file)}
                            rows={7} placeholder={t('import.bodyPlaceholder')} /></Field>
                        <Field label={t('import.file')}>
                            <input ref={fileInput} type="file" accept=".txt,.md,text/plain,text/markdown" className="block w-full text-[13px]"
                                onChange={(e) => {
                                    const selected = e.target.files?.[0]
                                    setFile(selected)
                                    if (selected && !title.trim()) setTitle(selected.name.replace(/\.[^.]+$/, '').slice(0, 255))
                                }} />
                        </Field>
                        {file && <Button size="small" theme="light" onClick={() => {
                            setFile(undefined)
                            if (fileInput.current) fileInput.current.value = ''
                        }}>{t('import.removeFile')}</Button>}
                        {tooLarge && <Banner type="warning" description={t('import.tooLarge')} closeIcon={null} />}
                    </>}
                </div>
            </Modal>
        </>
    )
}
