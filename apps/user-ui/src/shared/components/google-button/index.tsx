'use client';

import React, { useEffect, useRef, useState } from 'react';

type GoogleText = 'signin_with' | 'signup_with' | 'continue_with';
type GoogleCredentialResponse = { credential?: string };

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme: 'outline';
              size: 'large';
              text: GoogleText;
              shape: 'rectangular';
              width: number;
            }
          ) => void;
        };
      };
    };
  }
}

type Props = {
  onCredential: (credential: string) => void;
  text?: GoogleText;
  disabled?: boolean;
};

let googleScriptPromise: Promise<void> | undefined;

const loadGoogleIdentityScript = () => {
  if (window.google?.accounts.id) return Promise.resolve();

  if (!googleScriptPromise) {
    googleScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.accounts.id) {
          resolve();
        } else {
          googleScriptPromise = undefined;
          reject(new Error('Google sign-in could not be initialized.'));
        }
      };
      script.onerror = () => {
        googleScriptPromise = undefined;
        reject(new Error('Google sign-in could not be loaded.'));
      };
      document.head.appendChild(script);
    });
  }

  return googleScriptPromise;
};

const GoogleButton = ({
  onCredential,
  text = 'signin_with',
  disabled = false,
}: Props) => {
  const buttonContainerRef = useRef<HTMLDivElement>(null);
  const credentialHandlerRef = useRef(onCredential);
  const disabledRef = useRef(disabled);
  const [loadError, setLoadError] = useState<string | null>(null);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

  credentialHandlerRef.current = onCredential;
  disabledRef.current = disabled;

  useEffect(() => {
    if (!clientId) {
      setLoadError(
        'Google sign-in is not configured. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID.'
      );
      return;
    }

    let cancelled = false;
    void loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !buttonContainerRef.current || !window.google) return;

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: ({ credential }) => {
            if (credential && !disabledRef.current) {
              credentialHandlerRef.current(credential);
            }
          },
        });
        window.google.accounts.id.renderButton(buttonContainerRef.current, {
          theme: 'outline',
          size: 'large',
          text,
          shape: 'rectangular',
          width: Math.max(
            120,
            Math.min(buttonContainerRef.current.clientWidth || 320, 400)
          ),
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError('Google sign-in could not be loaded.');
      });

    return () => {
      cancelled = true;
      if (buttonContainerRef.current) {
        buttonContainerRef.current.replaceChildren();
      }
    };
  }, [clientId, text]);

  return (
    <div className="mx-auto w-full max-w-[400px]">
      {loadError ? (
        <p className="text-center text-sm text-red-600" role="alert">
          {loadError}
        </p>
      ) : (
        <>
          <div
            ref={buttonContainerRef}
            className={`flex min-h-10 justify-center ${
              disabled ? 'pointer-events-none opacity-60' : ''
            }`}
            aria-disabled={disabled}
            aria-busy={disabled}
            inert={disabled}
          />
          {disabled && (
            <p className="sr-only" aria-live="polite">
              Signing in with Google...
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default GoogleButton;
