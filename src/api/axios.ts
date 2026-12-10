import axios from "axios";
import { useAuthStore } from "../store/useAuthStore";
import { createOfflineEngine } from "../offline/offlineEngine";
import { queryClient } from "../lib/queryClient";

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL || "https://berekam.valuesstech.my.id/api/v1";
  if (typeof window !== "undefined") {
    const pageHost = window.location.hostname;
    const isLocalhostUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(configured);
    if (isLocalhostUrl && pageHost && pageHost !== "localhost" && pageHost !== "127.0.0.1") {
      try {
        const parsed = new URL(configured);
        parsed.hostname = pageHost;
        return parsed.toString().replace(/\/$/, "");
      } catch {
        return `http://${pageHost}:8000/api/v1`;
      }
    }
  }
  return configured;
}

const baseURL = resolveApiBaseUrl();

export const offlineEngine = createOfflineEngine({
  dbName: "arummy_rme_offline",
  baseURL,
  getToken: () => useAuthStore.getState().token,
  onUnauthorized: () => useAuthStore.getState().logout(),
  onDataSynced: () => {
    void queryClient.invalidateQueries();
  },
});

const apiClient = axios.create({
  baseURL,
  adapter: offlineEngine.adapter,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

apiClient.interceptors.request.use(
  (config) => {
    const token = useAuthStore.getState().token;
    if (token) {
      config.headers["Authorization"] = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

apiClient.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error.response && error.response.status === 401) {
      // Clear token and redirect to login
      useAuthStore.getState().logout();
    }
    return Promise.reject(error);
  },
);

export default apiClient;
