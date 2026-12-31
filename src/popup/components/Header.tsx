import React from 'react';

export default function Header() {
  return (
    <div className="p-4 bg-gradient-to-r from-primary-600 to-primary-700 text-white">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center">
          <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
            <path fillRule="evenodd" d="M7.2 2h9.6A2.2 2.2 0 0 1 19 4.200v16.600a1 1 0 0 1-1.550.830L12 18l-5.450 3.630A1 1 0 0 1 5 20.800V4.200A2.200 2.200 0 0 1 7.200 2zM11 5v4.600L9.400 8 8 9.400l4 4 4-4L14.600 8 13 9.600V5z" />
          </svg>
        </div>
        <div>
          <h1 className="text-lg font-semibold">Social Media Saver</h1>
          <p className="text-sm text-white/80">Save content to your site</p>
        </div>
      </div>
    </div>
  );
}
