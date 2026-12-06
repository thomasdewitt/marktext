import App from '@/pages/app'
import Preference from '@/pages/preference'
import Preview from '@/pages/preview'
import General from '@/prefComponents/general'
import Editor from '@/prefComponents/editor'
import Markdown from '@/prefComponents/markdown'
import Theme from '@/prefComponents/theme'
import Keybindings from '@/prefComponents/keybindings'

const routes = (type) => [
  {
    path: '/',
    redirect: type === 'editor' ? '/editor' : type === 'preview' ? '/preview' : '/preference'
  },
  {
    path: '/preview',
    component: Preview
  },
  {
    path: '/editor',
    component: App
  },
  {
    path: '/preference',
    component: Preference,
    children: [
      {
        path: '',
        component: General
      },
      {
        path: 'general',
        component: General,
        name: 'general'
      },
      {
        path: 'editor',
        component: Editor,
        name: 'editor'
      },
      {
        path: 'markdown',
        component: Markdown,
        name: 'markdown'
      },
      {
        path: 'theme',
        component: Theme,
        name: 'theme'
      },
      {
        path: 'keybindings',
        component: Keybindings,
        name: 'keybindings'
      }
    ]
  }
]

export default routes
