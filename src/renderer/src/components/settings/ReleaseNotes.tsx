import Markdown from 'react-markdown'
import type { ReleaseNotesProps } from '@/types/settings'

export default function ReleaseNotes({ notes }: ReleaseNotesProps) {
  const lines = notes.split(/\r?\n/).filter(line => line.trim())
  const markdown = lines.every(line => /^\s*•\s+/.test(line))
    ? lines.map(line => line.replace(/^\s*•\s+/, '- ')).join('\n')
    : notes

  return (
    <div tabIndex={0} className="release-notes max-h-56 space-y-2 overflow-y-auto wrap-anywhere [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li+li]:mt-2 [&_a]:underline [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold">
      <Markdown skipHtml>{markdown}</Markdown>
    </div>
  )
}
