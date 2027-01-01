import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  isManagedWorkspacePathLike,
  normalizeManagedWorkspaceImagePath,
  sanitizeWorkspaceImageCaption
} from './workspace-image-client'

export const WORKSPACE_IMAGE_PATH_ATTR = 'dataGuanlanWorkspaceImage'
export const WORKSPACE_IMAGE_ALT_ATTR = 'dataGuanlanWorkspaceAlt'

type MarkdownNode = {
  type: string
  value?: string
  url?: string
  alt?: string
  identifier?: string
  data?: { hName?: string; hProperties?: Record<string, string> }
  children?: MarkdownNode[]
}

const TEXT_WORKSPACE_IMAGE_RE =
  /(\[)?((?:file:\/\/|sandbox:)?\/workspace\/[^\s"'`<>()[\]{}，。；：！？、（）【】《》]+\.(?:png|jpe?g|webp))(\])?/gi

function createWorkspaceImageNode(workspacePath: string, alt?: string): MarkdownNode {
  return {
    type: 'guanlanWorkspaceImage',
    data: {
      hName: 'span',
      hProperties: {
        [WORKSPACE_IMAGE_PATH_ATTR]: workspacePath,
        [WORKSPACE_IMAGE_ALT_ATTR]: sanitizeWorkspaceImageCaption(alt)
      }
    }
  }
}

function extractNodeText(node: MarkdownNode): string {
  if (typeof node.value === 'string') {
    return node.value
  }
  return (node.children ?? []).map(extractNodeText).join('')
}

function resolveCandidateUrl(
  node: MarkdownNode,
  getDefinitions: () => Map<string, string>
): string | undefined {
  const rawUrl =
    (node.type === 'imageReference' || node.type === 'linkReference') && node.identifier
      ? getDefinitions().get(node.identifier.toUpperCase())
      : node.url
  if (!rawUrl) {
    return undefined
  }
  if (
    rawUrl.includes('/workspace/') ||
    rawUrl.startsWith('#orca-native-chat-file=') ||
    rawUrl.startsWith('#orca-native-chat-file-path=')
  ) {
    const route = routeNativeChatHref(rawUrl)
    if (route.kind === 'file') {
      return route.pathText
    }
  }
  return rawUrl
}

function splitTextWithWorkspaceImages(value: string): MarkdownNode[] | null {
  if (!value.includes('/workspace/')) {
    return null
  }
  TEXT_WORKSPACE_IMAGE_RE.lastIndex = 0
  let match = TEXT_WORKSPACE_IMAGE_RE.exec(value)
  if (!match) {
    return null
  }
  const output: MarkdownNode[] = []
  let cursor = 0
  while (match) {
    const leadingBracket = match[1]
    const rawPath = match[2] ?? ''
    const trailingBracket = match[3]
    const hasPairedBrackets = leadingBracket === '[' && trailingBracket === ']'
    const matchStart = match.index
    const pathStart = hasPairedBrackets
      ? matchStart
      : matchStart + (leadingBracket ? leadingBracket.length : 0)
    const pathEnd = hasPairedBrackets
      ? matchStart + match[0].length
      : pathStart + rawPath.length
    const normalized = normalizeManagedWorkspaceImagePath(rawPath)
    if (normalized) {
      if (pathStart > cursor) {
        output.push({ type: 'text', value: value.slice(cursor, pathStart) })
      }
      output.push(createWorkspaceImageNode(normalized))
      cursor = pathEnd
    }
    match = TEXT_WORKSPACE_IMAGE_RE.exec(value)
  }
  if (output.length === 0) {
    return null
  }
  if (cursor < value.length) {
    output.push({ type: 'text', value: value.slice(cursor) })
  }
  return output
}

function transformChildren(
  node: MarkdownNode,
  getDefinitions: () => Map<string, string>
): void {
  const originalChildren = node.children
  if (!originalChildren || node.type === 'code') {
    return
  }
  let nextChildren: MarkdownNode[] | undefined

  for (let index = 0; index < originalChildren.length; index += 1) {
    const child = originalChildren[index]
    if (!child) {
      continue
    }
    let replacement: MarkdownNode[] | null = null
    if (child.type === 'image' || child.type === 'imageReference') {
      const candidate = resolveCandidateUrl(child, getDefinitions)
      const normalized = normalizeManagedWorkspaceImagePath(candidate)
      if (normalized) {
        replacement = [createWorkspaceImageNode(normalized, child.alt)]
      } else if (candidate && isManagedWorkspacePathLike(candidate)) {
        // Intercept unsupported /workspace/... image targets (e.g. .svg or ..) so raw paths never leak.
        replacement = [createWorkspaceImageNode(candidate.trim(), child.alt)]
      }
    } else if (child.type === 'link' || child.type === 'linkReference') {
      const candidate = resolveCandidateUrl(child, getDefinitions)
      const normalized = normalizeManagedWorkspaceImagePath(candidate)
      if (normalized) {
        replacement = [createWorkspaceImageNode(normalized, extractNodeText(child))]
      }
    } else if (child.type === 'inlineCode' && typeof child.value === 'string') {
      if (child.value.includes('/workspace/')) {
        const normalized = normalizeManagedWorkspaceImagePath(child.value)
        if (normalized) {
          replacement = [createWorkspaceImageNode(normalized)]
        }
      }
    } else if (child.type === 'text' && typeof child.value === 'string') {
      replacement = splitTextWithWorkspaceImages(child.value)
    } else {
      transformChildren(child, getDefinitions)
    }

    if (replacement) {
      if (!nextChildren) {
        nextChildren = originalChildren.slice(0, index)
      }
      nextChildren.push(...replacement)
    } else if (nextChildren) {
      nextChildren.push(child)
    }
  }

  if (nextChildren) {
    node.children = nextChildren
  }
}

export function remarkManagedWorkspaceImages(): (tree: MarkdownNode) => void {
  return (tree) => {
    let definitions: Map<string, string> | null = null
    const getDefinitions = (): Map<string, string> => {
      if (definitions) {
        return definitions
      }
      const collected = new Map<string, string>()
      const collectDefinitions = (node: MarkdownNode): void => {
        if (node.type === 'definition' && node.identifier && node.url) {
          const key = node.identifier.toUpperCase()
          if (!collected.has(key)) {
            collected.set(key, node.url)
          }
        }
        for (const child of node.children ?? []) {
          collectDefinitions(child)
        }
      }
      collectDefinitions(tree)
      definitions = collected
      return collected
    }
    transformChildren(tree, getDefinitions)
  }
}
