import axios, { AxiosResponse } from "axios";

// The browser calls the gateway at its public address (baked in at build
// time). Server components call it at INTERNAL_API_URL when set: inside a
// container or cluster, "localhost" is not the gateway.
const axiosInstance = axios.create({
  baseURL:
    (typeof window === "undefined" && process.env.INTERNAL_API_URL) ||
    process.env.NEXT_PUBLIC_SERVER_URI,
  withCredentials: true,
});

let isRefreshing = false;
type RefreshSubscriber = {
  retry: () => Promise<AxiosResponse>;
  resolve: (response: AxiosResponse) => void;
  reject: (error: unknown) => void;
};

let refreshSubscribers: RefreshSubscriber[] = [];
const PUBLIC_AUTH_PATHS = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/set-password",
];

const isPublicAuthPage = () => {
  const pathname = window.location.pathname;
  return PUBLIC_AUTH_PATHS.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
};

// Handle logout and prevent infinite loops
const handleLogout = () => {
  if (!isPublicAuthPage() && window.location.pathname !== "/login") {
    window.location.href = "/login";
  }
};

// Add a failed request and both outcomes for its pending promise to the queue.
const subscribeTokenRefresh = (
  retry: () => Promise<AxiosResponse>,
  resolve: (response: AxiosResponse) => void,
  reject: (error: unknown) => void,
) => {
  refreshSubscribers.push({ retry, resolve, reject });
};

// Retry queued requests after a successful refresh.
const onRefreshSuccess = () => {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];

  subscribers.forEach(({ retry, resolve, reject }) => {
    retry().then(resolve).catch(reject);
  });
};

// Reject queued requests when the refresh token is invalid or expired.
const onRefreshFailure = (error: unknown) => {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];

  subscribers.forEach(({ reject }) => reject(error));
};

// Handle API requests
axiosInstance.interceptors.request.use(
  (config) => config,
  (error) => Promise.reject(error),
);

// Handle expired tokens and refresh logic
axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // prevent infinite retry loop
    if (error.response?.status == 401 && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise<AxiosResponse>((resolve, reject) => {
          subscribeTokenRefresh(
            () => axiosInstance(originalRequest),
            resolve,
            reject,
          );
        });
      }
      originalRequest._retry = true;
      isRefreshing = true;
      try {
        await axios.post(
          `${process.env.NEXT_PUBLIC_SERVER_URI}/api/v1/auth/refresh`,
          {},
          { withCredentials: true },
        );
        isRefreshing = false;
        onRefreshSuccess();
        return axiosInstance(originalRequest);
      } catch (error) {
        isRefreshing = false;
        onRefreshFailure(error);
        handleLogout();
        return Promise.reject(error);
      }
    }
    return Promise.reject(error);
  },
);

export default axiosInstance;
