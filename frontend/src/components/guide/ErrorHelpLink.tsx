import React from 'react';
import { findGuideErrorCode } from '../../api';
import { openGuide } from '../../utils/guide';

/** "Xem cách xử lý" cạnh thông báo lỗi; chỉ hiện với lỗi máy chủ có mã và có bài hướng dẫn. */
export const ErrorHelpLink: React.FC<{ message: string | null | undefined }> = ({ message }) => {
  const code = findGuideErrorCode(message);
  if (!code) return null;
  return (
    <button
      type="button"
      onClick={() => openGuide({ errorCode: code })}
      className="vico-hit ml-1.5 underline font-semibold whitespace-nowrap"
    >
      Xem cách xử lý
    </button>
  );
};
