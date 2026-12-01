import { Tag } from '@douyinfe/semi-ui'

export default function EpisodeSourceTag({ source, linked }: { source: string; linked?: boolean }) {
    if (source === 'novel' && linked) return <Tag color="cyan">原著续画</Tag>
    if (source === 'novel') return <Tag color="purple">小说改编</Tag>
    if (source === 'generated') return <Tag color="green">自由续画</Tag>
    return <Tag color="blue">{source === 'import_mangadex' ? '原作 MangaDex' : '漫画原作'}</Tag>
}
