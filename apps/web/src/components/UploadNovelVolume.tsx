import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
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
    const { t } = useTranslation(['novel', 'common'])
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
            Toast.success(t('uploadVolume.imported'))
            reset()
            onClose()
            onUploaded?.()
        },
    })

    return (
        <Modal
            title={t('uploadVolume.title')}
            visible={visible}
            onCancel={() => {
                if (!upload.isPending) onClose()
            }}
            onOk={() => upload.mutate()}
            confirmLoading={upload.isPending}
            okButtonProps={{ disabled: !file && !text.trim(), 'aria-label': t('uploadVolume.ok') }}
            cancelText={t('common:action.cancel')}
            okText={t('uploadVolume.ok')}
            width={620}
        >
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <Field label={t('uploadVolume.titleField')}><Input value={title} maxLength={255} onChange={setTitle} /></Field>
                    <Field label={t('uploadVolume.number')}>
                        <InputNumber min={1} precision={0} value={number ?? ''} onChange={(value) => setNumber(value ? Number(value) : undefined)} style={{ width: '100%' }} />
                    </Field>
                </div>
                <Field label={t('uploadVolume.file')}>
                    <input
                        key={fileInputVersion}
                        type="file"
                        accept=".txt,.md,.epub,text/plain,text/markdown,application/epub+zip"
                        className="block w-full text-[13px]"
                        onChange={(event) => setFile(event.target.files?.[0])}
                    />
                </Field>
                <Field label={t('uploadVolume.paste')}>
                    <TextArea
                        value={text}
                        onChange={setText}
                        disabled={Boolean(file)}
                        rows={9}
                        placeholder={t('uploadVolume.placeholder')}
                    />
                </Field>
            </div>
        </Modal>
    )
}
