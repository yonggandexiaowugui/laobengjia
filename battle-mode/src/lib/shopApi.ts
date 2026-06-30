// 商城/用户系统 API 封装
import type { ShopItem, UserInfo } from '../types'

const API_BASE = '/api'

export async function fetchUserInfo(clientId: string): Promise<UserInfo> {
  const res = await fetch(`${API_BASE}/user/${clientId}`)
  if (!res.ok) throw new Error('获取用户信息失败')
  return res.json()
}

export async function checkin(clientId: string): Promise<{ coins: number; reward: number }> {
  const res = await fetch(`${API_BASE}/user/${clientId}/checkin`, { method: 'POST' })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '签到失败')
  return data
}

export async function fetchShopItems(): Promise<ShopItem[]> {
  const res = await fetch(`${API_BASE}/shop/items`)
  if (!res.ok) throw new Error('获取道具列表失败')
  const data = await res.json()
  return data.items
}

export async function buyItem(clientId: string, itemId: string): Promise<{ coins: number; items: Record<string, number> }> {
  const res = await fetch(`${API_BASE}/shop/buy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, itemId }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '购买失败')
  return data
}

export async function useItem(clientId: string, itemId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/shop/use`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, itemId }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '使用失败')
}
