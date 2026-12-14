import { extname } from 'node:path';
import {
  SeedPluginError,
  type CapabilityDefinition,
  type SeedInvocation,
  type TranslationMessages,
} from '@motus-ai/seed-sdk';
import { BUILTIN_FILES_PLUGIN_ID } from '../../shared/builtin-capabilities';
import type { FileBroker } from '../brokers/files';

export const builtinFilesCapability: CapabilityDefinition = {
  id: 'files',
  version: 1,
  descriptionKey: 'capabilities.files.description',
  methods: [
    {
      name: 'list_filesystem_roots',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'list_filesystem_roots',
        'agent.hidden': true,
        'agent.workspace_roots': true,
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.list_filesystem_roots.display_name',
      descriptionKey: 'capabilities.files.methods.list_filesystem_roots.description',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
      },
    },
    {
      name: 'list_directory',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'list_directory',
        'agent.hidden_arguments': ['respect_system_visibility'],
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.attachment_mime_types': ['inode/directory'],
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.list_directory.display_name',
      descriptionKey: 'capabilities.files.methods.list_directory.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string', default: '' },
          limit: { type: 'number', minimum: 1, maximum: 500 },
          page_after: { type: 'string', maxLength: 1024 },
          respect_system_visibility: { type: 'boolean' },
        },
        required: ['root_id'],
        additionalProperties: false,
      },
    },
    {
      name: 'watch_changes',
      annotations: { 'seed.stream': true },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.watch_changes.display_name',
      descriptionKey: 'capabilities.files.methods.watch_changes.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string', default: '' },
          after: { type: 'number', minimum: 0 },
          wait_ms: { type: 'number', minimum: 0, maximum: 10000 },
          watch_id: { type: 'string', maxLength: 128 },
        },
        required: ['root_id'],
        additionalProperties: false,
      },
    },
    {
      name: 'get_file_metadata',
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.get_file_metadata.display_name',
      descriptionKey: 'capabilities.files.methods.get_file_metadata.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string', default: '' },
        },
        required: ['root_id'],
        additionalProperties: false,
      },
    },
    {
      name: 'search_files',
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.search_files.display_name',
      descriptionKey: 'capabilities.files.methods.search_files.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          query: { type: 'string' },
          path: { type: 'string', default: '' },
        },
        required: ['root_id', 'query'],
        additionalProperties: false,
      },
    },
    {
      name: 'find_files',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'find_files',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.find_files.display_name',
      descriptionKey: 'capabilities.files.methods.find_files.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          pattern: { type: 'string' },
          path: { type: 'string', default: '' },
          limit: { type: 'number', minimum: 1, maximum: 1000, default: 500 },
        },
        required: ['root_id', 'pattern'],
        additionalProperties: false,
      },
    },
    {
      name: 'search_file_contents',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'search_file_contents',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.search_file_contents.display_name',
      descriptionKey: 'capabilities.files.methods.search_file_contents.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          pattern: { type: 'string' },
          path: { type: 'string', default: '' },
          glob: { type: 'string' },
          ignoreCase: { type: 'boolean' },
          literal: { type: 'boolean' },
          context: { type: 'number', minimum: 0, maximum: 20 },
          limit: { type: 'number', minimum: 1, maximum: 500, default: 100 },
        },
        required: ['root_id', 'pattern'],
        additionalProperties: false,
      },
    },
    {
      name: 'read_file',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'read_file',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.attachment_mime_types': ['text/*', 'application/json', 'application/xml', 'application/yaml', 'application/x-yaml'],
        'agent.attachment_extensions': [
          '.md',
          '.markdown',
          '.txt',
          '.json',
          '.jsonl',
          '.csv',
          '.tsv',
          '.yaml',
          '.yml',
          '.xml',
          '.html',
          '.css',
          '.js',
          '.jsx',
          '.ts',
          '.tsx',
          '.py',
          '.sh',
          '.base',
          '.canvas',
          '.excalidraw',
          '.toml',
          '.ini',
          '.cfg',
          '.conf',
          '.log',
          '.sql',
          '.svg',
          '.rst',
          '.org',
          '.tex',
          '.vue',
          '.svelte',
          '.scss',
          '.less',
          '.go',
          '.rs',
          '.java',
          '.kt',
          '.swift',
          '.rb',
          '.php',
          '.c',
          '.h',
          '.cpp',
          '.hpp',
          '.cs',
          '.r',
          '.mjs',
          '.cjs',
          '.mts',
          '.cts',
          '.bat',
          '.ps1',
          '.zsh',
          '.bash',
          '.env',
          '.gitignore',
          '.editorconfig',
        ],
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.read_file.display_name',
      descriptionKey: 'capabilities.files.methods.read_file.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          offset: { type: 'number', minimum: 1 },
          limit: { type: 'number', minimum: 1, maximum: 2000, default: 2000 },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'read_image',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'read_image',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.content_result': true,
        'agent.attachment_mime_types': ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
        'agent.attachment_extensions': ['.png', '.jpg', '.jpeg', '.gif', '.webp'],
        'agent.required_model_input_modalities': ['image'],
      },
      risk: 'read',
      displayNameKey: 'capabilities.files.methods.read_image.display_name',
      descriptionKey: 'capabilities.files.methods.read_image.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        additionalProperties: true,
      },
    },
    {
      name: 'create_directory',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'create_directory',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
      },
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.create_directory.display_name',
      descriptionKey: 'capabilities.files.methods.create_directory.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'write_file',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'write_file',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.output_path_arguments': ['path'],
        'agent.hidden_arguments': ['expected_sha256', 'expected_hash'],
      },
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.write_file.display_name',
      descriptionKey: 'capabilities.files.methods.write_file.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          content: { type: 'string' },
          expected_sha256: { type: 'string' },
          create_only: {
            type: 'boolean',
            description: 'Create a new file without replacing an existing destination.',
          },
        },
        required: ['root_id', 'path', 'content'],
        additionalProperties: false,
      },
    },
    {
      name: 'edit_file',
      annotations: {
        'agent.tool': true,
        'agent.tool_name': 'edit_file',
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.hidden_arguments': ['expected_sha256', 'expected_hash'],
      },
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.edit_file.display_name',
      descriptionKey: 'capabilities.files.methods.edit_file.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: {
              type: 'object',
              properties: {
                oldText: { type: 'string' },
                newText: { type: 'string' },
              },
              required: ['oldText', 'newText'],
              additionalProperties: false,
            },
          },
        },
        required: ['root_id', 'path', 'edits'],
        additionalProperties: false,
      },
    },
    {
      name: 'copy_file',
      annotations: { 'agent.tool': true, 'agent.tool_name': 'copy_file', 'agent.content_result': true },
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.copy_file.display_name',
      descriptionKey: 'capabilities.files.methods.copy_file.description',
      inputSchema: {
        type: 'object',
        properties: {
          source_path: { type: 'string', minLength: 1, maxLength: 2048 },
          destination_path: { type: 'string', minLength: 1, maxLength: 2048 },
        },
        required: ['source_path', 'destination_path'],
        additionalProperties: false,
      },
    },
    {
      name: 'move_path',
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.move_path.display_name',
      descriptionKey: 'capabilities.files.methods.move_path.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          destination_path: { type: 'string' },
        },
        required: ['root_id', 'path', 'destination_path'],
        additionalProperties: false,
      },
    },
    {
      name: 'trash_path',
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.trash_path.display_name',
      descriptionKey: 'capabilities.files.methods.trash_path.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'import_artifact',
      risk: 'write',
      displayNameKey: 'capabilities.files.methods.import_artifact.display_name',
      descriptionKey: 'capabilities.files.methods.import_artifact.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          conflict: { type: 'string', enum: ['fail', 'overwrite', 'rename'] },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
    },
  ],
};

export const builtinFileBytesCapability: CapabilityDefinition = {
  id: 'file_bytes',
  version: 1,
  exposure: 'plugin',
  descriptionKey: 'capabilities.file_bytes.description',
  methods: [
    {
      name: 'read_file_bytes',
      risk: 'read',
      displayNameKey: 'capabilities.file_bytes.methods.read_file_bytes.display_name',
      descriptionKey: 'capabilities.file_bytes.methods.read_file_bytes.description',
      inputSchema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['root_id', 'path'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content_base64: { type: 'string' },
          size: { type: 'number' },
          sha256: { type: 'string' },
        },
        required: ['path', 'content_base64', 'size', 'sha256'],
        additionalProperties: false,
      },
    },
  ],
};

export const builtinFilesTranslations: Record<string, TranslationMessages> = {
  'zh-CN': {
    plugin: {
      name: '文件引擎',
      description: '查找、读取、创建、编辑和复制本地文件，并保存任务生成的文件。',
    },
    capabilities: {
      files: {
        description: '读取、搜索和修改本地文件系统中的文件。',
        errors: {
          archive_duplicate_path: '目录产物包含重复或冲突路径。',
          archive_path_escape: '目录产物包含不安全路径。',
          archive_symlink_forbidden: '目录产物不能包含符号链接。',
          archive_too_large: '目录产物解压后超过大小限制。',
          archive_too_many_entries: '目录产物包含过多文件。',
          binary_file: '此操作不支持二进制文件。',
          content_conflict: '文件在读取后已发生变化，请重新读取后再写入。',
          destination_exists: '目标路径已经存在。',
          destination_unavailable: '无法找到可用的目标名称。',
          directory_overwrite_forbidden: '不允许覆盖已有目录。',
          directory_required: '此操作需要目录路径。',
          directory_visibility_unavailable: '暂时无法读取系统的隐藏文件设置，请重新打开目录。',
          edit_target_ambiguous: '待替换内容出现多次，请提供更完整的上下文。',
          edit_target_missing: '未找到待替换内容。',
          file_too_large: '文件超过允许的大小。',
          filesystem_root_missing: '无效的文件系统根目录标识（root_id: {root_id}），请先通过根目录发现接口获取有效 root_id（非文件不存在或系统权限问题）。',
          filesystem_roots_unavailable: '当前没有可用的文件系统根目录。',
          input_checksum_mismatch: '下载的产物未通过完整性校验。',
          input_digest_rejected: '产物校验和无效。',
          input_download_failed: '产物下载失败。',
          input_required: '此操作需要经过认证的产物输入。',
          input_size_rejected: '产物大小无效或超过限制。',
          input_url_rejected: '不允许使用该产物下载地址。',
          invalid_arguments: '文件操作参数无效。',
          invalid_image: '所选文件不是受支持的 PNG、JPEG、GIF 或 WebP 图片。',
          invalid_path: '文件路径无效。',
          invalid_pattern: '搜索模式无效。',
          method_not_supported: 'Files 不支持方法：{method}',
          not_configured: 'Seed 尚未完成设备配置。',
          not_found: '文件或目录不存在。',
          os_file_permission_denied: '系统未授权访问该本地文件或文件夹，请在系统隐私设置中授权后重试。',
          parent_missing: '父目录不存在或超出文件系统根目录。',
          path_escape: '路径超出了文件系统根目录。',
          permission_denied: '文件系统根目录不提供所需访问能力。',
          plugin_invoke_error: '文件能力无法完成操作。',
          protected_path: 'Seed 不允许访问该受保护路径。',
          regular_file_required: '此操作需要普通文件。',
          sensitive_path: 'Seed 不允许访问可能包含凭据或密钥的路径。',
          symlink_forbidden: '此操作不允许使用符号链接。',
          source_changed: '复制期间源文件发生了变化。请等文件就绪后重试。',
          destination_changed: '复制期间目标目录发生了变化。请检查路径后重试。',
          atomic_copy_unavailable: '此目标文件系统无法在保证不覆盖已有文件的情况下完成复制。',
        },
        methods: {
          list_filesystem_roots: {
            display_name: '列出文件系统根目录',
            description: '列出当前任务可用的本地文件系统根目录。',
          },
          list_directory: {
            display_name: '列出目录',
            description: '列出目录内容。每项的 path 都是文件系统绝对路径；使用其他工具打开时原样传入。',
          },
          watch_changes: {
            display_name: '监听目录变化',
            description: '持续监听已授权目录中的文件变化。',
          },
          get_file_metadata: {
            display_name: '读取文件信息',
            description: '读取文件或目录元数据。',
          },
          search_files: {
            display_name: '搜索文件',
            description: '在项目目录内搜索文件。',
          },
          find_files: {
            display_name: '查找文件',
            description:
              '在本地文件系统中按 Glob 模式查找文件。搜索当前工作区以外的目录时，path 填该目录的绝对路径。结果中的 paths 是绝对路径；调用其他工具时原样传入，不要根据文件名重新拼接。',
          },
          search_file_contents: {
            display_name: '搜索文件内容',
            description:
              '按正则、Glob、大小写、上下文和结果数量搜索文件内容。匹配结果的路径是绝对路径，可原样传给其他工具。',
          },
          read_file: {
            display_name: '读取文件',
            description: '读取文本文件。',
          },
          read_image: {
            display_name: '读取图片',
            description: '为支持视觉输入的模型读取 PNG、JPEG、GIF 或 WebP 图片。',
          },
          create_directory: {
            display_name: '创建目录',
            description: '创建目录及缺失的多级父目录，再向其中写入文件；已有目录保持不变。',
          },
          write_file: {
            display_name: '写入文件',
            description: '创建或覆盖文件。',
          },
          edit_file: {
            display_name: '编辑文件',
            description: '按已观察版本编辑文件。',
          },
          copy_file: {
            display_name: '复制文件',
            description:
              '复制本地原文件，保留原始字节和已有的目标文件。请提供源文件和目标文件的绝对路径，目标路径需包含文件名。结果显示复制成功或目标已存在。',
          },
          move_path: {
            display_name: '移动文件或目录',
            description: '移动文件或目录。',
          },
          trash_path: {
            display_name: '移到废纸篓',
            description: '将文件或目录移到废纸篓。',
          },
          import_artifact: {
            display_name: '导入产物',
            description: '将云端产物导入本地项目。',
          },
        },
      },
      file_bytes: {
        description: '为明确声明依赖的本地插件读取本地文件字节。',
        errors: {
          file_too_large: '文件超过支持的大小。',
          filesystem_root_missing: '无效的文件系统根目录标识（root_id: {root_id}），请先通过根目录发现接口获取有效 root_id（非文件不存在或系统权限问题）。',
          filesystem_roots_unavailable: '当前没有可用的文件系统根目录。',
          invalid_arguments: '文件操作参数无效。',
          invalid_path: '文件路径无效。',
          not_found: '未找到文件。',
          os_file_permission_denied: '系统未授权访问该本地文件，请在系统隐私设置中授权后重试。',
          path_escape: '路径超出了文件系统根目录。',
          permission_denied: '文件系统根目录不提供读取能力。',
          protected_path: 'Seed 不允许访问该受保护路径。',
          regular_file_required: '此操作需要普通文件。',
          sensitive_path: 'Seed 不允许访问可能包含凭据或密钥的路径。',
          symlink_forbidden: '此操作不允许使用符号链接。',
        },
        methods: {
          read_file_bytes: {
            display_name: '读取文件字节',
            description: '为其他插件读取本地文件，并返回有大小限制的 Base64 字节。',
          },
        },
      },
    },
  },
  'en-US': {
    plugin: {
      name: 'File Engine',
      description: 'Find, read, create, edit, and copy local files, and save files generated by tasks.',
    },
    capabilities: {
      files: {
        description: 'Read, search, and modify files on the local filesystem.',
        errors: {
          archive_duplicate_path: 'The directory artifact contains duplicate or conflicting paths.',
          archive_path_escape: 'The directory artifact contains an unsafe path.',
          archive_symlink_forbidden: 'Directory artifacts cannot contain symbolic links.',
          archive_too_large: 'The extracted directory artifact is too large.',
          archive_too_many_entries: 'The directory artifact contains too many files.',
          binary_file: 'This operation does not support binary files.',
          content_conflict: 'The file changed after it was read. Read it again before writing.',
          destination_exists: 'The destination already exists.',
          destination_unavailable: 'No available destination name could be found.',
          directory_overwrite_forbidden: 'An existing directory cannot be overwritten.',
          directory_required: 'This operation requires a directory.',
          directory_visibility_unavailable: 'The system’s hidden-file settings could not be read. Reopen the folder to try again.',
          edit_target_ambiguous: 'The text to replace occurs more than once. Provide more context.',
          edit_target_missing: 'The text to replace was not found.',
          file_too_large: 'The file exceeds the allowed size.',
          filesystem_root_missing: 'Invalid filesystem root identifier (root_id: {root_id}). Obtain a valid root_id via root discovery first; this does not indicate a missing file or OS permission denial.',
          filesystem_roots_unavailable: 'No filesystem roots are currently available.',
          input_checksum_mismatch: 'The downloaded artifact failed integrity verification.',
          input_digest_rejected: 'The artifact checksum is invalid.',
          input_download_failed: 'The artifact download failed.',
          input_required: 'This operation requires an authenticated artifact input.',
          input_size_rejected: 'The artifact size is invalid or exceeds the limit.',
          input_url_rejected: 'The artifact download URL is not allowed.',
          invalid_arguments: 'The file operation arguments are invalid.',
          invalid_image: 'The selected file is not a supported PNG, JPEG, GIF, or WebP image.',
          invalid_path: 'The file path is invalid.',
          invalid_pattern: 'The search pattern is invalid.',
          method_not_supported: 'Files does not support method: {method}',
          not_configured: 'Seed has not completed device configuration.',
          not_found: 'The file or directory was not found.',
          os_file_permission_denied: 'The operating system denied access to this local file or folder. Grant access in System Privacy Settings and retry.',
          parent_missing: 'The parent directory is unavailable or outside the filesystem root.',
          path_escape: 'The path is outside the filesystem root.',
          permission_denied: 'The filesystem root does not provide the required access.',
          plugin_invoke_error: 'Files could not complete the operation.',
          protected_path: 'Seed does not allow access to this protected path.',
          regular_file_required: 'This operation requires a regular file.',
          sensitive_path: 'Seed does not allow access to paths that may contain credentials or secrets.',
          symlink_forbidden: 'Symbolic links are not allowed for this operation.',
          source_changed: 'The source changed during the copy. Try again once the file is ready.',
          destination_changed: 'The destination folder changed during the copy. Check the path and try again.',
          atomic_copy_unavailable: 'This destination filesystem cannot safely copy the file without risking an overwrite.',
        },
        methods: {
          list_filesystem_roots: {
            display_name: 'List filesystem roots',
            description: 'List local filesystem roots available to the current task.',
          },
          list_directory: {
            display_name: 'List directory',
            description:
              "List directory contents. Each entry's path is an absolute filesystem path; pass it unchanged when opening that file with another tool.",
          },
          watch_changes: {
            display_name: 'Watch directory changes',
            description: 'Continuously watch an authorized directory for file changes.',
          },
          get_file_metadata: {
            display_name: 'Read file metadata',
            description: 'Read file or folder metadata.',
          },
          search_files: {
            display_name: 'Search files',
            description: 'Search for files within a project folder.',
          },
          find_files: {
            display_name: 'Find files',
            description:
              'Find files by glob pattern on the local filesystem. Set path to an absolute directory when searching outside the current workspace. Results contain absolute paths; pass a matched path unchanged to another tool instead of rebuilding it from the filename.',
          },
          search_file_contents: {
            display_name: 'Search file contents',
            description:
              'Search file contents with regex, glob, case, context, and result limits. Match paths are absolute and can be passed unchanged to other tools.',
          },
          read_file: {
            display_name: 'Read file',
            description: 'Read a text file.',
          },
          read_image: {
            display_name: 'Read image',
            description: 'Read a PNG, JPEG, GIF, or WebP image for a vision-capable model.',
          },
          create_directory: {
            display_name: 'Create directory',
            description:
              'Create a directory and any missing parent directories before writing files into it. An existing directory is left unchanged.',
          },
          write_file: {
            display_name: 'Write file',
            description: 'Create or overwrite a file.',
          },
          edit_file: {
            display_name: 'Edit file',
            description: 'Edit a file against its observed version.',
          },
          copy_file: {
            display_name: 'Copy file',
            description:
              'Copy a local file without altering its contents or replacing an existing destination. Provide the absolute source path and absolute destination file path, including the file name. The result reports copied or destination_exists.',
          },
          move_path: {
            display_name: 'Move file or directory',
            description: 'Move a file or folder.',
          },
          trash_path: {
            display_name: 'Move to trash',
            description: 'Move a file or folder to the trash.',
          },
          import_artifact: {
            display_name: 'Import artifact',
            description: 'Import a cloud artifact into a local project.',
          },
        },
      },
      file_bytes: {
        description: 'Read local file bytes for explicitly declared local plugin consumers.',
        errors: {
          file_too_large: 'The file exceeds the supported size.',
          filesystem_root_missing: 'Invalid filesystem root identifier (root_id: {root_id}). Obtain a valid root_id via root discovery first; this does not indicate a missing file or OS permission denial.',
          filesystem_roots_unavailable: 'No filesystem roots are currently available.',
          invalid_arguments: 'The file operation arguments are invalid.',
          invalid_path: 'The file path is invalid.',
          not_found: 'The file was not found.',
          os_file_permission_denied: 'The operating system denied access to this local file. Grant access in System Privacy Settings and retry.',
          path_escape: 'The path is outside the filesystem root.',
          permission_denied: 'The filesystem root does not provide read access.',
          protected_path: 'Seed does not allow access to this protected path.',
          regular_file_required: 'This operation requires a regular file.',
          sensitive_path: 'Seed does not allow access to paths that may contain credentials or secrets.',
          symlink_forbidden: 'Symbolic links are not allowed for this operation.',
        },
        methods: {
          read_file_bytes: {
            display_name: 'Read file bytes',
            description: 'Read a local file as bounded base64 bytes for another plugin.',
          },
        },
      },
    },
  },
};

const brokerMethods = {
  list_filesystem_roots: 'roots',
  list_directory: 'list',
  watch_changes: 'watch',
  get_file_metadata: 'stat',
  search_files: 'search',
  find_files: 'find',
  search_file_contents: 'grep',
  read_file: 'read',
  read_image: 'read_binary',
  create_directory: 'mkdir',
  write_file: 'write',
  edit_file: 'edit',
  move_path: 'move',
  copy_file: 'copy',
  trash_path: 'delete',
  import_artifact: 'import',
} as const;

type PublicMethod = keyof typeof brokerMethods;
const MAX_AGENT_READ_LINES = 2_000;
const MAX_AGENT_READ_BYTES = 48 * 1024;
const MAX_AGENT_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_FIND_LIMIT = 500;
const MAX_FIND_LIMIT = 1_000;
const DEFAULT_SEARCH_LIMIT = 100;
const MAX_SEARCH_LIMIT = 500;

function isPublicMethod(method: string): method is PublicMethod {
  return method in brokerMethods;
}

function boundedInteger(value: unknown, fallback: number, maximum: number): number {
  const number = Number(value);
  return Math.min(maximum, Math.max(1, Math.floor(Number.isFinite(number) ? number : fallback)));
}

function boundedLineWindow(content: string, offsetValue: unknown, limitValue: unknown) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const offset = boundedInteger(offsetValue, 1, Number.MAX_SAFE_INTEGER);
  const limit = boundedInteger(limitValue, MAX_AGENT_READ_LINES, MAX_AGENT_READ_LINES);
  const selected: string[] = [];
  let bytes = 0;
  let lineTruncated = false;
  for (const line of lines.slice(offset - 1, offset - 1 + limit)) {
    const separatorBytes = selected.length ? 1 : 0;
    const lineBytes = Buffer.byteLength(line);
    if (bytes + separatorBytes + lineBytes <= MAX_AGENT_READ_BYTES) {
      selected.push(line);
      bytes += separatorBytes + lineBytes;
      continue;
    }
    if (!selected.length) {
      selected.push(Buffer.from(line).subarray(0, MAX_AGENT_READ_BYTES).toString('utf8'));
      lineTruncated = true;
    }
    break;
  }
  const linesRead = selected.length;
  const hasMore = lineTruncated || offset - 1 + linesRead < lines.length;
  return {
    content: selected.join('\n'),
    line_offset: offset,
    lines_read: linesRead,
    next_line_offset: hasMore && !lineTruncated ? offset + linesRead : null,
    has_more: hasMore,
    line_truncated: lineTruncated,
  };
}

function imageMimeType(path: unknown, contentBase64: unknown): string | null {
  if (typeof contentBase64 !== 'string') return null;
  const body = Buffer.from(contentBase64, 'base64');
  if (
    body.length >= 8 &&
    body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return 'image/jpeg';
  }
  if (body.length >= 6 && ['GIF87a', 'GIF89a'].includes(body.subarray(0, 6).toString('ascii'))) {
    return 'image/gif';
  }
  if (
    body.length >= 12 &&
    body.subarray(0, 4).toString('ascii') === 'RIFF' &&
    body.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  const extension = extname(String(path || '')).toLocaleLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(extension)) {
    throw new SeedPluginError(
      'invalid_image',
      'The file extension indicates an image, but its contents are not a supported image.',
    );
  }
  return null;
}

/**
 * Built-in Seed file engine capability handler (`files` and `file_bytes`).
 * Delegates directly to FileBroker with exact compatibility for plugins and Agents.
 */
export class BuiltinFilesService {
  private readonly activeCopies = new Map<string, AbortController>();

  constructor(private readonly fileBroker: FileBroker) {}

  cancelByRequestId(requestId: string): void {
    const controller = this.activeCopies.get(requestId);
    if (controller) controller.abort();
    void this.fileBroker
      .invoke(
        'cancel_copy',
        { request_id: requestId, arguments: {} } as SeedInvocation,
        undefined,
        BUILTIN_FILES_PLUGIN_ID,
      )
      .catch(() => undefined);
  }

  stop(): void {
    for (const [requestId, controller] of this.activeCopies) {
      controller.abort();
      void this.fileBroker
        .invoke(
          'cancel_copy',
          { request_id: requestId, arguments: {} } as SeedInvocation,
          undefined,
          BUILTIN_FILES_PLUGIN_ID,
        )
        .catch(() => undefined);
    }
    this.activeCopies.clear();
  }

  async invoke(
    capability: string,
    method: string,
    request: SeedInvocation,
    assertActive?: () => void,
  ): Promise<unknown> {
    if (capability === 'file_bytes') {
      if (method !== 'read_file_bytes') {
        throw new SeedPluginError('method_not_supported', `File bytes does not support method: ${method}`, {
          method,
        });
      }
      return await this.fileBroker.invoke('read_binary', request, assertActive, BUILTIN_FILES_PLUGIN_ID);
    }

    if (capability !== 'files') {
      throw new SeedPluginError('method_not_supported', `Unsupported capability: ${capability}`, { method });
    }
    if (!isPublicMethod(method)) {
      throw new SeedPluginError('method_not_supported', `Files does not support method: ${method}`, { method });
    }

    const brokerMethod = brokerMethods[method];

    if (method === 'copy_file') {
      const { request_id, arguments: args } = request;
      const controller = new AbortController();
      this.activeCopies.set(request_id, controller);
      const signal =
        request.signal instanceof AbortSignal ? AbortSignal.any([controller.signal, request.signal]) : controller.signal;
      try {
        const result = (await this.fileBroker.invoke(
          brokerMethod,
          { ...request, arguments: args, signal },
          assertActive,
          BUILTIN_FILES_PLUGIN_ID,
        )) as Record<string, unknown>;
        return { ...result, content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
      } finally {
        this.activeCopies.delete(request_id);
      }
    }

    if (method === 'read_image') {
      const result = (await this.fileBroker.invoke(
        'read_binary',
        request,
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      )) as { content_base64?: unknown; size?: unknown; path?: unknown; sha256?: unknown };
      const size = Number(result.size);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_AGENT_IMAGE_BYTES) {
        throw new SeedPluginError('file_too_large', 'Image files cannot exceed 10 MiB.');
      }
      const mimeType = imageMimeType(result.path ?? request.arguments.path, result.content_base64);
      if (!mimeType) throw new SeedPluginError('invalid_image', 'The selected file is not a supported image.');
      return {
        content: [{ type: 'image', data: String(result.content_base64), mime_type: mimeType }],
        details: { path: result.path, size, sha256: result.sha256, mime_type: mimeType },
      };
    }

    if (method === 'read_file') {
      const result = (await this.fileBroker.invoke(
        'read',
        { ...request, arguments: { ...request.arguments, offset: 0, length: 1024 * 1024 } },
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      )) as { content?: unknown; truncated?: unknown; [key: string]: unknown };
      const window = boundedLineWindow(
        String(result.content || ''),
        request.arguments.offset,
        request.arguments.limit,
      );
      const brokerTruncated = result.truncated === true;
      return {
        ...result,
        ...window,
        has_more: window.has_more || brokerTruncated,
        truncated: window.has_more || brokerTruncated,
      };
    }

    if (
      method === 'write_file' &&
      request.arguments.create_only !== true &&
      request.arguments.expected_sha256 === undefined &&
      request.arguments.expected_hash === undefined
    ) {
      let expectedHash: string | undefined;
      try {
        const current = (await this.fileBroker.invoke(
          'read',
          { ...request, arguments: { root_id: request.arguments.root_id, path: request.arguments.path } },
          assertActive,
          BUILTIN_FILES_PLUGIN_ID,
        )) as { sha256?: unknown };
        expectedHash = typeof current.sha256 === 'string' ? current.sha256 : undefined;
      } catch {
        // Destination may not exist yet.
      }
      return await this.fileBroker.invoke(
        brokerMethod,
        {
          ...request,
          arguments: { ...request.arguments, ...(expectedHash ? { expected_sha256: expectedHash } : {}) },
        },
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      );
    }

    if (method === 'edit_file' && Array.isArray(request.arguments.edits)) {
      const current = (await this.fileBroker.invoke(
        'read',
        { ...request, arguments: { root_id: request.arguments.root_id, path: request.arguments.path } },
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      )) as { sha256?: unknown };
      return await this.fileBroker.invoke(
        brokerMethod,
        {
          ...request,
          arguments: {
            root_id: request.arguments.root_id,
            path: request.arguments.path,
            expected_sha256: String(current.sha256 || ''),
            replacements: request.arguments.edits.map((edit) => {
              const value = edit && typeof edit === 'object' ? (edit as Record<string, unknown>) : {};
              return { old_text: String(value.oldText || ''), new_text: String(value.newText || '') };
            }),
          },
        },
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      );
    }

    if (method === 'find_files' || method === 'search_file_contents') {
      const maximum = method === 'find_files' ? MAX_FIND_LIMIT : MAX_SEARCH_LIMIT;
      const fallback = method === 'find_files' ? DEFAULT_FIND_LIMIT : DEFAULT_SEARCH_LIMIT;
      return await this.fileBroker.invoke(
        brokerMethod,
        {
          ...request,
          arguments: { ...request.arguments, limit: boundedInteger(request.arguments.limit, fallback, maximum) },
        },
        assertActive,
        BUILTIN_FILES_PLUGIN_ID,
      );
    }

    return await this.fileBroker.invoke(brokerMethod, request, assertActive, BUILTIN_FILES_PLUGIN_ID);
  }
}
