import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import { applyInitialTheme } from './stores/theme'
import 'vue-toastification/dist/index.css'
import './style.css'

const app = createApp(App)
app.use(createPinia())

void applyInitialTheme().finally(() => {
  app.mount('#app')
})
