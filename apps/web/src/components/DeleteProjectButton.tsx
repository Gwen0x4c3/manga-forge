import { useState } from 'react'
import { Button, Modal, Toast } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { projectService, type Project } from '@/services/project'
import { IconDelete } from "@/components/StudioIcons"

export default function DeleteProjectButton({ project, onDeleted }: {
    project: Project
    onDeleted: () => void
}) {
    const { t } = useTranslation('projects')
    const [open, setOpen] = useState(false)
    const client = useQueryClient()
    const remove = useMutation({
        mutationFn: () => projectService.delete(project.id),
        onSuccess: () => {
            setOpen(false)
            onDeleted()
            client.invalidateQueries({ queryKey: ['projects'] })
            client.invalidateQueries({ queryKey: ['projects-nav'] })
            Toast.success(t('toast.deleted'))
        },
    })
    return (
        <>
            <Button size="small" type="danger" theme="borderless" icon={<IconDelete />} aria-label={t('delete.ariaLabel')} title={t('delete.ariaLabel')} onClick={() => setOpen(true)} />
            <Modal
                title={t('delete.title', { title: project.title })}
                visible={open}
                okText={t('delete.confirm')}
                okType="danger"
                confirmLoading={remove.isPending}
                onOk={() => { if (!remove.isPending) remove.mutate() }}
                onCancel={() => { if (!remove.isPending) setOpen(false) }}
            >
                {t(project.has_novel ? 'delete.bodyWithNovel' : 'delete.body')}
                <p>{t('delete.bodyKept')}</p>
            </Modal>
        </>
    )
}
