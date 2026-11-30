import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Banner, Button, Empty, Spin } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { Project } from '@/services/project'
import SourceFindings from '@/pages/NovelStudio/SourceFindings'

export default function NovelSourceMemory({ project, view }: { project: Project; view: 'pits' | 'story' }) {
    const series = useQuery({
        queryKey: ['novel', project.id],
        queryFn: () => novelService.get(project.id),
        enabled: project.has_novel,
        refetchInterval: (query) => query.state.data?.volumes.some(
            (volume) => volume.chapters.some((chapter) => chapter.analysis_status === 'running'),
        ) ? 3000 : false,
    })
    const isClueView = view === 'pits'
    const title = isClueView ? '原著伏笔' : '原著事实与设定'
    const chapters = series.data?.volumes.flatMap((volume) => volume.chapters) || []
    const findings = (series.data?.findings || []).filter((item) => (
        item.kind === (isClueView ? 'foreshadow' : 'fact') && item.evidence.length > 0
    ))
    const source = `/projects/${project.id}/novel?tab=source`
    const emptyDescription = chapters.some((chapter) => chapter.analysis_status === 'completed')
        ? `已理解的章节暂无可展示的${isClueView ? '原著伏笔' : '原著事实'}。`
        : chapters.some((chapter) => chapter.analysis_status !== 'not_applicable')
          ? '理解原文章节后，此处会显示有原文依据的条目。'
          : '导入小说正文后，可在原著工作台开始理解章节。'

    return (
        <section className="max-w-5xl space-y-5">
            <header className="border-b border-[var(--border)] pb-4 space-y-2">
                <p className="m-0 text-sm text-[var(--text-muted)]">{project.title}</p>
                <h1 className="m-0 font-editorial text-2xl font-bold">{title}</h1>
                <p className="m-0 text-sm text-[var(--text-secondary)]">
                    {isClueView ? '核对改编涉及的铺设、呼应与回收。展开条目可查看引文并跳到原文。' : '核对改编需要保持一致的设定与剧情事实。展开条目可查看引文并跳到原文。'}
                </p>
                <Link to={source} className="inline-block text-sm text-[var(--accent)] hover:underline">查看原著章节</Link>
            </header>
            {series.isLoading && <Spin />}
            {series.isError && (
                <div className="space-y-2">
                    <Banner type="danger" description="无法加载原著证据。" closeIcon={null} />
                    <Button size="small" onClick={() => series.refetch()}>重试</Button>
                </div>
            )}
            {findings.length > 0 && series.data && <SourceFindings projectId={project.id} series={series.data} findings={findings} />}
            {!series.isLoading && !series.isError && findings.length === 0 && <Empty description={emptyDescription} />}
            <footer className="border-t border-[var(--border)] pt-3 text-sm">
                <Link to={`?view=${view}&mode=continuation`} className="text-[var(--accent)] hover:underline">
                    {isClueView ? '管理续作伏笔' : '打开续作设定与剧情记忆'}
                </Link>
            </footer>
        </section>
    )
}
