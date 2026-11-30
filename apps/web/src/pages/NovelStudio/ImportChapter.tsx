import { useMemo, useRef, useState } from 'react'
import { Banner, Button, Input, InputNumber, Modal, RadioGroup, Select, TextArea, Toast } from '@douyinfe/semi-ui'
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
            Toast.success(album ? '插图集已保存，可以添加图片' : '章节已保存')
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
            }}>导入单章</Button>
            <Modal visible={visible} title="导入单章" width={620} okText={album ? '保存插图集' : '保存本章'}
                confirmLoading={submit.isPending}
                okButtonProps={{ disabled: !volumeNumber || volumeTaken || !order || !title.trim() || tooLarge
                    || (!album && !file && !text.trim()) }}
                onOk={() => { if (!submit.isPending) submit.mutate() }}
                onCancel={() => { if (!submit.isPending) setVisible(false) }}>
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="所属卷">
                            <Select value={target} style={{ width: '100%' }}
                                optionList={[...volumes.map((v) => ({ value: v.id, label: `卷 ${v.number} ${v.title}` })),
                                    { value: 'new', label: '新建卷' }]}
                                onChange={(id) => {
                                    setTarget(String(id))
                                    setOrder(nextChapter(volumes.find((v) => v.id === id)))
                                }} />
                        </Field>
                        <Field label="卷内序号"><InputNumber value={order || ''} min={1} max={2147483647} precision={0}
                            onChange={(v) => setOrder(Number(v))} style={{ width: '100%' }} /></Field>
                    </div>
                    {target === 'new' && (
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="新卷卷号"><InputNumber value={newNumber || ''} min={1} max={2147483647}
                                precision={0} onChange={(v) => setNewNumber(Number(v))} style={{ width: '100%' }} /></Field>
                            <Field label="卷名（可选）"><Input value={volumeTitle} onChange={setVolumeTitle} maxLength={255} /></Field>
                        </div>
                    )}
                    {volumeTaken && <Banner type="warning" description="这个卷号已存在，请在所属卷中选取。" closeIcon={null} />}
                    <RadioGroup type="button" aria-label="章节类型" value={album ? 'illustrations' : 'text'}
                        options={[{ label: '正文章节', value: 'text' }, { label: '插图集', value: 'illustrations' }]}
                        onChange={(e) => {
                            const isAlbum = e.target.value === 'illustrations'
                            setAlbum(isAlbum)
                            if (isAlbum) setFile(undefined)
                            if (isAlbum && !title) setTitle('插图')
                            else if (!isAlbum && title === '插图') setTitle('')
                        }} />
                    <Field label="章节标题"><Input value={title} onChange={setTitle} maxLength={255}
                        placeholder={album ? '卷首彩页' : '第一话 初恋×前奏曲'} /></Field>
                    {album ? <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]">保存后，在「原著插图」中上传本章图片。</p> : <>
                        <Field label="本章正文"><TextArea value={text} onChange={setText} disabled={Boolean(file)}
                            rows={7} placeholder="直接粘贴这一话的正文，小标题会保留在本章内。" /></Field>
                        <Field label="或上传单章文件（UTF-8 TXT / MD，最多 16 MiB）">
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
                        }}>移除所选文件</Button>}
                        {tooLarge && <Banner type="warning" description="本章正文超过 16 MiB，请检查所选内容。" closeIcon={null} />}
                    </>}
                </div>
            </Modal>
        </>
    )
}
