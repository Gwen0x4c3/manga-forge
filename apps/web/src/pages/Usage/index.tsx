import UsagePanel from '@/components/UsagePanel'

export default function UsagePage() {
    return (
        <div className="space-y-8">
            <header className="space-y-1">
                <h1 className="text-[24px] font-semibold m-0 text-[var(--text-primary)]">
                    模型用量与作图日志
                </h1>
                <p className="text-[14px] leading-relaxed m-0 max-w-[60ch] text-[var(--text-secondary)]">
                    实时统计全部 LLM 对话、向量嵌入与图像生成调用的输入/输出 Token、Prompt 缓存读写命中率、模型分布与耗时。
                </p>
            </header>
            <UsagePanel />
        </div>
    )
}
