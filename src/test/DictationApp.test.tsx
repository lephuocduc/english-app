import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, expect, it, beforeEach } from 'vitest'
import App from '../App'

import { storage } from '../lib/storage/storage'

const testVideo = {
  id: 'video-UF8uR6Z6KLc',
  title: 'Steve Jobs: Connecting the Dots (Stanford 2005)',
  videoId: 'UF8uR6Z6KLc',
  language: 'English (US)',
  transcriptSource: 'YouTube Video Transcript',
  isVerified: true,
  level: 'Intermediate' as const,
  description: 'Bài phát biểu nổi tiếng của Steve Jobs tại Stanford',
  sentences: [
    {
      id: 'seg-1',
      startTime: 24,
      endTime: 30,
      text: 'I am honored to be with you today at your commencement from one of the finest universities in the world.',
      translation: 'Tôi rất vinh dự được có mặt cùng các bạn hôm nay tại lễ tốt nghiệp từ một trong những trường đại học tốt nhất trên thế giới.',
      hint: 'honored, commencement, finest universities',
    },
    {
      id: 'seg-2',
      startTime: 30,
      endTime: 36,
      text: "I never graduated from college. Truth be told, this is the closest I've ever gotten to a college graduation.",
      translation: 'Tôi chưa từng tốt nghiệp đại học.',
      hint: 'graduated, truth be told, graduation',
    },
    {
      id: 'seg-3',
      startTime: 37,
      endTime: 44,
      text: "Today I want to tell you three stories from my life. That's it. No big deal. Just three stories.",
      translation: 'Hôm nay tôi muốn kể cho các bạn nghe ba câu chuyện.',
      hint: 'three stories, no big deal',
    },
    {
      id: 'seg-4',
      startTime: 44,
      endTime: 50,
      text: 'The first story is about connecting the dots.',
      translation: 'Câu chuyện đầu tiên là về việc kết nối các dấu chấm.',
      hint: 'connecting the dots',
    },
    {
      id: 'seg-5',
      startTime: 51,
      endTime: 58,
      text: 'I dropped out of Reed College after the first six months.',
      translation: 'Tôi bỏ học tại trường Cao đẳng Reed sau sáu tháng đầu.',
      hint: 'dropped out, stayed around',
    },
  ],
}

describe('ListenFlow Integration & UI Tests', () => {
  beforeEach(() => {
    window.localStorage.clear()
    storage.saveVideos([testVideo])
    storage.saveActiveLessonId(testVideo.id)

    // Mock YouTube IFrame API
    window.YT = {
      Player: class MockPlayer {
        seekTo = () => {}
        playVideo = () => {}
        pauseVideo = () => {}
        getCurrentTime = () => 25
        setPlaybackRate = () => {}
        destroy = () => {}
        constructor(_id: any, opts: any) {
          setTimeout(() => {
            opts.events?.onReady?.({ target: this })
          }, 0)
        }
      },
      PlayerState: {
        UNSTARTED: -1,
        ENDED: 0,
        PLAYING: 1,
        PAUSED: 2,
        BUFFERING: 3,
        CUED: 5,
      },
    } as any

    if (window.onYouTubeIframeAPIReady) {
      window.onYouTubeIframeAPIReady()
    }
  })

  it('renders application header and main navigation tabs', () => {
    render(<App />)

    expect(screen.getAllByText('ListenFlow')[0]).toBeInTheDocument()
    // Check navigation buttons
    expect(screen.getAllByText('Practice')[0]).toBeInTheDocument()
    expect(screen.getAllByText('My Videos')[0]).toBeInTheDocument()
    expect(screen.getAllByText('Vocabulary')[0]).toBeInTheDocument()
    expect(screen.getAllByText('Progress')[0]).toBeInTheDocument()
  })

  it('renders practice studio with YouTube player container and active YouTube video', () => {
    render(<App />)

    expect(
      screen.getByText('Steve Jobs: Connecting the Dots (Stanford 2005)')
    ).toBeInTheDocument()
    expect(screen.getByText(/YouTube ID: UF8uR6Z6KLc/i)).toBeInTheDocument()
    expect(screen.getByText(/Sentence 1 of 5/)).toBeInTheDocument()
    expect(
      screen.getByPlaceholderText(/Type what you hear/i)
    ).toBeInTheDocument()
  })

  it('reveals and hides the expected transcript answer when clicking the toggle button', () => {
    render(<App />)

    const revealBtn = screen.getByRole('button', { name: /Show Answer/i })
    expect(revealBtn).toBeInTheDocument()

    // Click to reveal
    fireEvent.click(revealBtn)
    expect(screen.getByText(/Official Transcript/i)).toBeInTheDocument()
    expect(
      screen.getAllByText(
        'I am honored to be with you today at your commencement from one of the finest universities in the world.'
      )[0]
    ).toBeInTheDocument()

    // Click to hide
    const hideBtn = screen.getByRole('button', { name: /Hide Answer/i })
    fireEvent.click(hideBtn)
    expect(screen.queryByText(/Official Transcript/i)).not.toBeInTheDocument()
  })

  it('submits answer and displays 100% score for exact match', () => {
    render(<App />)

    const input = screen.getByPlaceholderText(/Type what you hear/i)
    fireEvent.change(input, {
      target: {
        value:
          'I am honored to be with you today at your commencement from one of the finest universities in the world.',
      },
    })

    const checkBtn = screen.getByRole('button', { name: /Check Answer/i })
    fireEvent.click(checkBtn)

    expect(screen.getAllByText('100%')[0]).toBeInTheDocument()
    expect(
      screen.getByText(/Excellent! You listened and typed 100% correctly!/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Correct: 20')).toBeInTheDocument()
  })

  it('submits partial answer and shows word breakdown with missing words', () => {
    render(<App />)

    const input = screen.getByPlaceholderText(/Type what you hear/i)
    fireEvent.change(input, {
      target: {
        value: 'I am honored to be with you today',
      },
    })

    const checkBtn = screen.getByRole('button', { name: /Check Answer/i })
    fireEvent.click(checkBtn)

    expect(screen.getAllByText(/Word Similarity/i)[0]).toBeInTheDocument()
    expect(screen.getByText(/Missing:/i)).toBeInTheDocument()
  })

  it('navigates between sentence segments and updates active segment index', () => {
    render(<App />)

    expect(screen.getByText(/Sentence 1 of 5/)).toBeInTheDocument()

    // Next button is disabled initially because sentence 1 is not completed (sequential listening)
    const nextBtns = screen.getAllByTitle(/tuần tự|Next sentence/i)
    expect(nextBtns[0]).toBeDisabled()

    // Reveal sentence 1 to unlock progression
    const revealBtn = screen.getByText(/Show Answer/i)
    fireEvent.click(revealBtn)

    // Now next button is enabled
    expect(nextBtns[0]).not.toBeDisabled()
    fireEvent.click(nextBtns[0])

    expect(screen.getByText(/Sentence 2 of 5/)).toBeInTheDocument()

    // Click previous sentence button
    const prevBtn = screen.getByTitle('Previous sentence')
    fireEvent.click(prevBtn)

    expect(screen.getByText(/Sentence 1 of 5/)).toBeInTheDocument()
  })

  it('switches to My Videos tab and displays saved YouTube videos', () => {
    render(<App />)

    const videosTabBtn = screen.getAllByText('My Videos')[0]
    fireEvent.click(videosTabBtn)

    expect(screen.getByText(/Saved Videos/i)).toBeInTheDocument()
    expect(
      screen.getAllByText('Steve Jobs: Connecting the Dots (Stanford 2005)')[0]
    ).toBeInTheDocument()
  })

  it('opens confirmation modal and allows deleting a video from library', () => {
    render(<App />)

    const videosTabBtn = screen.getAllByText('My Videos')[0]
    fireEvent.click(videosTabBtn)

    const deleteBtn = screen.getByTitle('Delete video from library')
    fireEvent.click(deleteBtn)

    // Modal appears
    const modal = screen.getByRole('dialog')
    expect(within(modal).getByText('Xóa video khỏi thư viện?')).toBeInTheDocument()
    expect(within(modal).getByText(/Steve Jobs: Connecting the Dots/i)).toBeInTheDocument()

    // Cancel deletion
    const cancelBtn = within(modal).getByRole('button', { name: /Hủy/i })
    fireEvent.click(cancelBtn)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Confirm deletion
    fireEvent.click(deleteBtn)
    const modalAgain = screen.getByRole('dialog')
    const confirmBtn = within(modalAgain).getByRole('button', { name: /Xóa video này/i })
    fireEvent.click(confirmBtn)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Steve Jobs: Connecting the Dots (Stanford 2005)')).not.toBeInTheDocument()
  })

  it('handles invalid custom YouTube URL with a clear error in import form', () => {
    render(<App />)

    // Switch to My Videos tab where import form is located
    const videosTabBtn = screen.getAllByText('My Videos')[0]
    fireEvent.click(videosTabBtn)

    const urlInput = screen.getByPlaceholderText(/Paste YouTube link/i)
    fireEvent.change(urlInput, { target: { value: 'https://vimeo.com/999999' } })

    const submitBtn = screen.getByRole('button', { name: /Load Video into Player/i })
    fireEvent.click(submitBtn)

    expect(
      screen.getByText(/The provided link is not from YouTube/i)
    ).toBeInTheDocument()
  })

  it('allows importing a valid YouTube URL from the quick URL bar and displays it', () => {
    render(<App />)

    const toggleBtn = screen.queryByTitle('Dán link YouTube mới') || screen.queryByRole('button', { name: /\+ Dán link/i })
    if (toggleBtn) fireEvent.click(toggleBtn)

    const quickInput = screen.getByPlaceholderText(/Paste any YouTube link/)
    fireEvent.change(quickInput, {
      target: { value: 'https://www.youtube.com/watch?v=arj7oStGLkU' },
    })

    const submitBtn = screen.getByRole('button', { name: /Load Video/i })
    fireEvent.click(submitBtn)

    expect(screen.getByText(/YouTube ID: arj7oStGLkU/i)).toBeInTheDocument()
  })

  it('navigates to Vocabulary tab and shows empty state', () => {
    render(<App />)

    const vocabTabBtn = screen.getAllByText('Vocabulary')[0]
    fireEvent.click(vocabTabBtn)

    expect(screen.getByText(/No vocabulary in your notebook yet/i)).toBeInTheDocument()
  })

  it('replaying vocabulary item navigates to practice tab, selects the exact sentence at boundary timestamp, and plays audio', async () => {
    const seekToSpy = vi.fn()
    const playVideoSpy = vi.fn()
    window.YT = {
      Player: class SpyMockPlayer {
        seekTo = seekToSpy
        playVideo = playVideoSpy
        pauseVideo = vi.fn()
        getCurrentTime = () => 30
        setPlaybackRate = vi.fn()
        destroy = vi.fn()
        constructor(_id: any, opts: any) {
          setTimeout(() => {
            opts.events?.onReady?.({ target: this })
          }, 0)
        }
      },
      PlayerState: window.YT!.PlayerState,
    } as any

    storage.saveVocabulary([
      {
        id: 'vocab-test-1',
        word: 'graduated',
        meaning: 'tốt nghiệp',
        // Timestamp 30 sits right on boundary between seg-1 (24..30) and seg-2 (30..36)
        contextSentence: "I never graduated from college. Truth be told, this is the closest I've ever gotten to a college graduation.",
        timestamp: 30,
        videoId: 'UF8uR6Z6KLc',
        lessonTitle: 'Steve Jobs',
        savedAt: new Date().toISOString(),
      },
    ])

    render(<App />)

    // Switch to Vocabulary tab
    const vocabTabBtn = screen.getAllByText('Vocabulary')[0]
    fireEvent.click(vocabTabBtn)

    expect(screen.getByText('graduated')).toBeInTheDocument()

    // Click Replay button on vocabulary item
    const replayBtns = screen.getAllByRole('button', { name: /Replay/i })
    fireEvent.click(replayBtns[replayBtns.length - 1])

    // Should return to Practice tab and jump to Sentence 2 (startTime 30, NOT seg-1)
    expect(screen.getByText(/Sentence 2 of 5/i)).toBeInTheDocument()

    // Wait for YT.Player onReady after returning from Vocabulary tab
    await new Promise((r) => setTimeout(r, 20))
    expect(seekToSpy).toHaveBeenCalledWith(30, true)
    expect(playVideoSpy).toHaveBeenCalled()
  })

  it('navigates to Progress tab and displays statistics overview', () => {
    render(<App />)

    const progressTabBtn = screen.getAllByText('Progress')[0]
    fireEvent.click(progressTabBtn)

    expect(screen.getByText('Progress & Training Results')).toBeInTheDocument()
    expect(screen.getByText('Sentences Practiced')).toBeInTheDocument()
    expect(screen.getByText('Avg Word Similarity')).toBeInTheDocument()
  })

  it('opens and closes keyboard shortcuts modal', () => {
    render(<App />)

    const shortcutsBtn = screen.getByTitle('Keyboard shortcuts')
    fireEvent.click(shortcutsBtn)

    expect(screen.getByText('Keyboard Shortcuts')).toBeInTheDocument()
    expect(
      screen.getByText('Submit and check your typed answer')
    ).toBeInTheDocument()

    const closeBtn = screen.getByRole('button', { name: /Got it/i })
    fireEvent.click(closeBtn)

    expect(screen.queryByText('Keyboard Shortcuts')).not.toBeInTheDocument()
  })

  it('displays due vocabulary count in Navbar tab badge rather than total vocabulary count', () => {
    // 3 total words: 1 due, 2 mastered
    storage.saveVocabulary([
      {
        id: 'v-due-1',
        word: 'extraordinary',
        meaning: 'phi thường',
        contextSentence: 'An extraordinary achievement.',
        timestamp: 10,
        videoId: 'UF8uR6Z6KLc',
        lessonTitle: 'Steve Jobs',
        savedAt: '2026-10-10T00:00:00Z',
        mastered: false,
        interval: 0,
        repetitions: 0,
      },
      {
        id: 'v-mastered-1',
        word: 'graduation',
        meaning: 'lễ tốt nghiệp',
        contextSentence: 'Closest to college graduation.',
        timestamp: 20,
        videoId: 'UF8uR6Z6KLc',
        lessonTitle: 'Steve Jobs',
        savedAt: '2026-10-10T00:00:00Z',
        mastered: true,
        interval: 30,
        dueDate: '2026-11-15',
        lastReviewedAt: '2026-10-10T00:00:00Z',
      },
      {
        id: 'v-mastered-2',
        word: 'connect',
        meaning: 'kết nối',
        contextSentence: 'Connecting the dots.',
        timestamp: 30,
        videoId: 'UF8uR6Z6KLc',
        lessonTitle: 'Steve Jobs',
        savedAt: '2026-10-10T00:00:00Z',
        mastered: true,
        interval: 30,
        dueDate: '2026-11-15',
        lastReviewedAt: '2026-10-10T00:00:00Z',
      },
    ])

    render(<App />)

    // Navbar should display badge with count 1 (due words), NOT 3 (total words)
    const vocabNavBtn = screen.getAllByRole('button', { name: /Vocabulary/i })[0]
    expect(within(vocabNavBtn).getByText('1')).toBeInTheDocument()
    expect(within(vocabNavBtn).queryByText('3')).not.toBeInTheDocument()
  })

  it('shows "Không còn bài để luyện" on Practice tab when all lessons are completed', () => {
    const singleLesson = {
      id: 'lesson-done-only',
      videoId: 'audio-done-only',
      sourceType: 'audio' as const,
      title: 'Completed Call',
      description: 'Already finished lesson',
      language: 'en',
      level: 'Intermediate' as const,
      sentences: [
        { id: 's-1', startTime: 0, endTime: 4, text: 'Hello team.' },
      ],
    }
    storage.saveVideos([singleLesson])
    storage.saveActiveLessonId(singleLesson.id)
    storage.saveSentenceProgress(
      singleLesson.id,
      {
        sentenceId: 's-1',
        userInput: 'Hello team.',
        score: 100,
        isRevealed: false,
        attempts: 1,
        completed: true,
        lastAttemptAt: new Date().toISOString(),
      },
      's-1'
    )

    render(<App />)

    expect(screen.getByText('Không còn bài để luyện')).toBeInTheDocument()
    expect(screen.getByText(/Bạn đã hoàn thành tất cả 1 bài trong thư viện/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mở danh sách bài học \(1\)/i })).toBeInTheDocument()
  })
})
