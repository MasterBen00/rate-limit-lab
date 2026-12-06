import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import './style.css'
import App from './App.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'lab', component: () => import('./pages/LabPage.vue'), props: { compare: false } },
    { path: '/compare', name: 'compare', component: () => import('./pages/LabPage.vue'), props: { compare: true } },
    { path: '/replay', name: 'replay', component: () => import('./pages/ReplayPage.vue') },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue') },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

createApp(App).use(router).mount('#app')
