'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { ChevronDown, LogOut, Package, Shield } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useId, useRef, useState } from 'react';
import useUser from 'apps/user-ui/src/hooks/useUser';
import axiosInstance from 'apps/user-ui/src/utils/axiosInstance';
import ProfileIcon from '../../../assets/svgs/profile-icon';
import { getApiErrorMessage } from "apps/user-ui/src/utils/api-error";

const AccountMenu = ({ compact = false }: { compact?: boolean }) => {
  const { user, isLoading } = useUser();
  const [isOpen, setIsOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const router = useRouter();

  const logoutMutation = useMutation({
    mutationFn: () => axiosInstance.post('/api/v1/auth/logout'),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ['user'] });
      setIsOpen(false);
      router.replace('/login');
      router.refresh();
    },
    onError: (error: AxiosError<{ message?: string }>) => {
      setLogoutError(
        getApiErrorMessage(error) || 'Unable to sign out. Try again.'
      );
    },
  });

  useEffect(() => {
    if (!isOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen]);

  const displayName =
    typeof user?.name === 'string' && user.name.trim()
      ? user.name.trim()
      : user?.email || 'Account';
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part: string) => part[0])
    .join('')
    .toUpperCase();

  if (!user) {
    return (
      <Link
        href="/login"
        aria-label={isLoading ? 'Loading account' : 'Sign in'}
        className="flex min-h-11 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-1 transition hover:border-slate-300 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 md:px-2"
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white">
          <ProfileIcon />
        </span>
        {!compact && (
          <span className="hidden text-left sm:block">
            <span className="block text-[10px] font-medium text-slate-500">
              Hello,
            </span>
            <span className="block text-xs font-semibold text-slate-800 md:text-sm">
              {isLoading ? '...' : 'Sign In'}
            </span>
          </span>
        )}
      </Link>
    );
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Account: ${displayName}`}
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={() => {
          setLogoutError(null);
          setIsOpen((open) => !open);
        }}
        className="flex min-h-11 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-1 text-left transition hover:border-slate-300 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 md:px-2"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-100 bg-blue-50 text-xs font-semibold text-blue-700">
          {initials || <ProfileIcon />}
        </span>
        {!compact && (
          <span className="hidden max-w-28 text-left sm:block md:max-w-36">
            <span className="block text-[10px] font-medium text-slate-500">
              Hello,
            </span>
            <span className="block truncate text-xs font-semibold text-slate-800 md:text-sm">
              {displayName}
            </span>
          </span>
        )}
        {!compact && (
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`hidden text-slate-500 transition-transform sm:block ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>

      {isOpen && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-[120] mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-xl"
        >
          <p className="text-xs text-slate-500">Signed in as</p>
          <p className="truncate text-sm font-semibold text-slate-900">
            {displayName}
          </p>
          {user.email && (
            <p className="truncate text-xs text-slate-600">{user.email}</p>
          )}
          <div className="my-3 border-t border-slate-100" />
          <Link
            href="/orders"
            onClick={() => setIsOpen(false)}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Package size={17} aria-hidden="true" />
            Your orders
          </Link>
          {user.role === 'admin' && (
            <Link
              href="/admin"
              onClick={() => setIsOpen(false)}
              className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <Shield size={17} aria-hidden="true" />
              Admin
            </Link>
          )}
          <button
            type="button"
            disabled={logoutMutation.isPending}
            onClick={() => {
              setLogoutError(null);
              logoutMutation.mutate();
            }}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-wait disabled:opacity-60"
          >
            <LogOut size={17} aria-hidden="true" />
            {logoutMutation.isPending ? 'Signing out...' : 'Sign out'}
          </button>
          {logoutError && (
            <p className="mt-2 text-xs text-red-600" role="alert">
              {logoutError}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default AccountMenu;
