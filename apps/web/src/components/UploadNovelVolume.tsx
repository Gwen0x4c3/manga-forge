import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Input, InputNumber, Modal, TextArea, Toast } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import { Field } from '@/pages/NovelStudio/fields'

export default function UploadNovelVolume({ projectId, visible, onClose, onUploaded, createSeries = false }: {
    projectId: string
    visible: boolean
    onClose: () => void
    onUploaded?: () => void
    createSeries?: boolean
}) {
    const queryClient = useQueryClient()
    const [title, setTitle] = useState('')
    const [number, setNumber] = useState<number>()
    const [text, setText] = useState('')
    const [file, setFile] = useState<File>()
    const [fileInputVersion, setFileInputVersion] = useState(0)
    const reset = () => {
        setTitle('')
        setNumber(undefined)
        setText('')
        setFile(undefined)
        setFileInputVersion((version) => version + 1)
    }
    const upload = useMutation({
        mutationFn: async () => {
            const body = new FormData()
            if (title.trim()) body.set('title', title.trim())
            if (number !== undefined) body.set('number', String(number))
            if (file) body.set('file', file)
            else body.set('text', text)
            if (createSeries) await novelService.create(projectId)
            return novelService.upload(projectId, body)
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
            queryClient.invalidateQueries({ queryKey: ['projects'] })
            queryClient.invalidateQueries({ queryKey: ['projects-nav'] })
            Toast.success('已导入小说卷')
            reset()
            onClose()
            onUploaded?.()
        },
    })

    return (
        <Modal
            title="导入小说卷"
            visible={visible}
            onCancel={() => {
                if (!upload.isPending) onClose()
            }}
            onOk={() => upload.mutate()}
            confirmLoading={upload.isPending}
            okButtonProps={{ disabled: !file && !text.trim(), 'aria-label': '导入并识别章节' }}
            cancelText="取消"
            okText="导入并识别章节"
            width={620}
        >
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="卷名（可选）"><Input value={title} maxLength={255} onChange={setTitle} /></Field>
                    <Field label="卷号（可选）">
                        <InputNumber min={1} precision={0} value={number ?? ''} onChange={(value) => setNumber(value ? Number(value) : undefined)} style={{ width: '100%' }} />
                    </Field>
                </div>
                <Field label="上传 TXT、Markdown 或 EPUB">
                    <input
                        key={fileInputVersion}
                        type="file"
                        accept=".txt,.md,.epub,text/plain,text/markdown,application/epub+zip"
                        className="block w-full text-[13px]"
                        onChange={(event) => setFile(event.target.files?.[0])}
                    />
                </Field>
                <Field label="或粘贴小说原文">
                    <TextArea
                        value={text}
                        onChange={setText}
                        disabled={Boolean(file)}
                        rows={9}
                        placeholder={'第一章 雨夜\n\n把每个章节标题放在单独一行。'}
                    />
                </Field>
            </div>
        </Modal>
    )
}
