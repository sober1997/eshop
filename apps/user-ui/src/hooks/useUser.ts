import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import axiosInstance from "../utils/axiosInstance";

// fetch user data from API
const fetchUser = async () => {
  const response = await axiosInstance.get("/api/logged-in-user");
  return response.data.user;
};

const useUser = () => {
  const pathname = usePathname();
  const publicAuthRoutes = [
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/set-password",
  ];
  const shouldSkipUserCheck = publicAuthRoutes.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  const {
    data: user,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["user"],
    queryFn: fetchUser,
    staleTime: 1000 * 60 * 5,
    retry: 1,
    enabled: !shouldSkipUserCheck,
  });
  return { user, isLoading, isError, refetch };
};

export default useUser;
