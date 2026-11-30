import { useState } from 'react'
import { Button, Modal, Toast } from '@douyinfe/semi-ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { projectService, type Project } from '@/services/project'
import { IconDelete } from "@/components/StudioIcons"

export default function DeleteProjectButton({ project, onDeleted }: {
    project: Project
    onDeleted: () => void
}) {
    const [open, setOpen] = useState(false)
    const client = useQueryClient()
    const remove = useMutation({
        mutationFn: () => projectService.delete(project.id),
        onSuccess: () => {
            setOpen(false)
            onDeleted()
            client.invalidateQueries({ queryKey: ['projects'] })
            client.invalidateQueries({ queryKey: ['projects-nav'] })
            Toast.success('作品已删除')
        },
    })
    return (
        <>
            <Button size="small" type="danger" theme="borderless" icon={<IconDelete />} aria-label="删除作品" title="删除作品" onClick={() => setOpen(true)} />
            <Modal
                title={`删除《${project.title}》？`}
                visible={open}
                okText="确认删除作品"
                okType="danger"
                confirmLoading={remove.isPending}
                onOk={() => { if (!remove.isPending) remove.mutate() }}
                onCancel={() => { if (!remove.isPending) setOpen(false) }}
            >
                将永久删除这部作品的全部分支、漫画章节、人物资产和剧情记忆。
                {project.has_novel && '小说原文、章节理解和改编方案也会一并删除。'}
                <p>对象存储中的图片、视频、已导出的文件及用量记录会保留。</p>
            </Modal>
        </>
    )
}
