import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { VocabularyView } from '../features/vocabulary/VocabularyView'
import { FlashcardReviewModal } from '../features/vocabulary/FlashcardReviewModal'
import { AddVocabularyModal } from '../features/vocabulary/AddVocabularyModal'
import type { VocabularyItem } from '../types'

const mockVocabList: VocabularyItem[] = [
  {
    id: 'v1',
    word: 'resilient',
    meaning: 'kiên cường, có khả năng phục hồi',
    contextSentence: 'They are resilient in the face of difficulties.',
    contextSentenceTranslation: 'Họ rất kiên cường trước những khó khăn.',
    timestamp: 45,
    videoId: 'abc123',
    lessonTitle: 'Steve Jobs Speech',
    savedAt: '2026-10-01T00:00:00Z',
    mastered: false,
    interval: 0,
    repetitions: 0,
  },
  {
    id: 'v2',
    word: 'curiosity',
    meaning: 'sự tò mò, hiếu kỳ',
    contextSentence: 'Curiosity led him to discover new things.',
    contextSentenceTranslation: 'Sự tò mò đã đưa anh ấy đến việc khám phá những điều mới mẻ.',
    timestamp: 90,
    videoId: 'abc123',
    lessonTitle: 'Steve Jobs Speech',
    savedAt: '2026-10-02T00:00:00Z',
    mastered: true,
    interval: 30,
    repetitions: 4,
    dueDate: '2026-11-01',
    lastReviewedAt: '2026-10-02T00:00:00Z',
  },
]

describe('VocabularyView & Flashcard Anki SRS Integration Tests', () => {
  it('renders SRS statistics bar with total, due, and mastered counts', () => {
    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={vi.fn()}
      />
    )

    expect(screen.getByText('Total Words')).toBeInTheDocument()
    expect(screen.getByText('Due Today')).toBeInTheDocument()
    expect(screen.queryByText('Learning')).not.toBeInTheDocument()
    expect(screen.getAllByText('Mastered')[0]).toBeInTheDocument()

    // Button Review Flashcards (x) strictly displays count of words due today (1 word due)
    expect(screen.getByRole('button', { name: /Review Flashcards \(1\)/i })).toBeInTheDocument()

    // Words displayed
    expect(screen.getByText('resilient')).toBeInTheDocument()
    expect(screen.getByText('curiosity')).toBeInTheDocument()
  })

  it('displays Review Flashcards (0) when all words are mastered or not due yet', () => {
    const allMastered = mockVocabList.map((item) => ({ ...item, mastered: true }))
    render(
      <VocabularyView
        vocabularyList={allMastered}
        onRemoveVocabulary={vi.fn()}
      />
    )

    expect(screen.getByRole('button', { name: /Review Flashcards \(0\)/i })).toBeInTheDocument()
  })

  it('filters vocabulary cards by tab (All, Due, Mastered)', () => {
    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={vi.fn()}
      />
    )

    // Initially both words visible under All
    expect(screen.getByText('resilient')).toBeInTheDocument()
    expect(screen.getByText('curiosity')).toBeInTheDocument()

    // Filter by Mastered tab
    const masteredTab = screen.getByRole('button', { name: /Mastered/i })
    fireEvent.click(masteredTab)

    expect(screen.getByText('curiosity')).toBeInTheDocument()
    expect(screen.queryByText('resilient')).not.toBeInTheDocument()

    // Filter by Due tab
    const dueTab = screen.getByRole('button', { name: /Due/i })
    fireEvent.click(dueTab)

    expect(screen.getByText('resilient')).toBeInTheDocument()
    expect(screen.queryByText('curiosity')).not.toBeInTheDocument()

    // Learning tab is removed
    expect(screen.queryByRole('button', { name: /Learning/i })).not.toBeInTheDocument()
  })

  it('does not display manual toggle mastered button on cards (mastery managed via SM-2 review)', () => {
    const onUpdateVocabulary = vi.fn()
    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={vi.fn()}
        onUpdateVocabulary={onUpdateVocabulary}
      />
    )

    expect(screen.queryByTitle('Mark as mastered')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Unmark mastered')).not.toBeInTheDocument()
  })

  it('searches and filters words by query string', () => {
    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText(/Search/i)
    fireEvent.change(searchInput, { target: { value: 'kiên cường' } })

    expect(screen.getByText('resilient')).toBeInTheDocument()
    expect(screen.queryByText('curiosity')).not.toBeInTheDocument()
  })

  it('opens confirmation modal before deleting vocabulary, cancels or confirms deletion', () => {
    const onRemoveVocabulary = vi.fn()
    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={onRemoveVocabulary}
      />
    )

    // Find delete button for first word
    const deleteBtns = screen.getAllByTitle('Delete word')
    fireEvent.click(deleteBtns[0])

    // Confirmation modal should appear with word name and warning
    const modal = screen.getByRole('dialog')
    expect(within(modal).getByText('Xóa từ vựng?')).toBeInTheDocument()
    expect(within(modal).getByText(/Bạn có chắc chắn muốn xóa từ/i)).toBeInTheDocument()
    expect(within(modal).getByText(/resilient/i)).toBeInTheDocument()
    expect(within(modal).getByText(/Toàn bộ câu ngữ cảnh và tiến trình ôn tập Spaced Repetition/i)).toBeInTheDocument()

    // Clicking "Hủy" cancels without deleting
    const cancelBtn = within(modal).getByRole('button', { name: /Hủy/i })
    fireEvent.click(cancelBtn)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onRemoveVocabulary).not.toHaveBeenCalled()

    // Re-open modal and confirm deletion
    fireEvent.click(deleteBtns[0])
    const modalAgain = screen.getByRole('dialog')
    const confirmBtn = within(modalAgain).getByRole('button', { name: /Xóa từ này/i })
    fireEvent.click(confirmBtn)

    expect(onRemoveVocabulary).toHaveBeenCalledWith('v1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('provides a listen button for each vocabulary example sentence', () => {
    const speakMock = vi.fn()
    const cancelMock = vi.fn()
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { speak: speakMock, cancel: cancelMock, getVoices: () => [] },
    })
    ;(globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      class {
        text: string
        lang = ''
        rate = 1
        constructor(t: string) {
          this.text = t
        }
      }

    render(
      <VocabularyView
        vocabularyList={mockVocabList}
        onRemoveVocabulary={vi.fn()}
      />
    )

    const listenSentenceBtns = screen.getAllByRole('button', { name: /Listen to example sentence/i })
    expect(listenSentenceBtns).toHaveLength(2)

    fireEvent.click(listenSentenceBtns[0])
    expect(cancelMock).toHaveBeenCalled()
    expect(speakMock).toHaveBeenCalledTimes(1)
    expect((speakMock.mock.calls[0][0] as { text: string }).text).toBe(
      mockVocabList[0].contextSentence
    )
  })

  it('renders 4-part contextual vocabulary layout: Word - POS, Anh - Anh, Anh - Việt, and example sentence', () => {
    const contextualItem: VocabularyItem = {
      id: 'v-ctx-1',
      word: 'sharply',
      meaning: '(adv) một cách mạnh mẽ, đột ngột',
      englishDefinition: 'suddenly and by a large amount',
      contextSentence: 'And cache writes dropped sharply because customers are getting saved results cleanly again.',
      contextSentenceTranslation: 'Và lượt ghi cache đã giảm mạnh vì khách hàng lại nhận được kết quả đã lưu một cách ổn định.',
      timestamp: 12,
      videoId: 'audio-13',
      lessonTitle: 'B1 | 13. Live Search',
      savedAt: '2026-12-01T00:00:00Z',
      mastered: false,
    }

    render(
      <VocabularyView
        vocabularyList={[contextualItem]}
        onRemoveVocabulary={vi.fn()}
      />
    )

    expect(screen.getByText('sharply')).toBeInTheDocument()
    expect(screen.getByText('ADV')).toBeInTheDocument()
    expect(screen.getByText('Anh - Anh:')).toBeInTheDocument()
    expect(screen.getByText('suddenly and by a large amount')).toBeInTheDocument()
    expect(screen.getByText('Anh - Việt:')).toBeInTheDocument()
    expect(screen.getByText('một cách mạnh mẽ, đột ngột')).toBeInTheDocument()
    expect(screen.getByText(/cache writes dropped sharply/i)).toBeInTheDocument()
  })
})

describe('FlashcardReviewModal Component', () => {
  it('renders front side of card, flips on click, and provides SM-2 rating buttons', () => {
    const onUpdateVocabulary = vi.fn()
    const onClose = vi.fn()

    render(
      <FlashcardReviewModal
        isOpen={true}
        onClose={onClose}
        itemsToReview={mockVocabList}
        onUpdateVocabulary={onUpdateVocabulary}
      />
    )

    // Modal title
    expect(screen.getByText(/Flashcard Review/i)).toBeInTheDocument()
    // Front side shows English word & example sentence listen button
    expect(screen.getByText('resilient')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Listen to example sentence/i })).toBeInTheDocument()

    // Meaning not shown before flip
    expect(screen.queryByText('kiên cường, có khả năng phục hồi')).not.toBeInTheDocument()

    // Flip card button
    const flipBtn = screen.getByRole('button', { name: /Flip Card/i })
    fireEvent.click(flipBtn)

    // Back side shows Vietnamese meaning
    expect(screen.getByText('kiên cường, có khả năng phục hồi')).toBeInTheDocument()

    // Anki SM-2 buttons available
    const againBtn = screen.getByText(/1\. Again/i)
    const hardBtn = screen.getByText(/2\. Hard/i)
    const goodBtn = screen.getByText(/3\. Good/i)
    const easyBtn = screen.getByText(/4\. Easy/i)

    expect(againBtn).toBeInTheDocument()
    expect(hardBtn).toBeInTheDocument()
    expect(goodBtn).toBeInTheDocument()
    expect(easyBtn).toBeInTheDocument()

    // Click Good rating
    fireEvent.click(goodBtn)

    expect(onUpdateVocabulary).toHaveBeenCalledTimes(1)
    const updated = onUpdateVocabulary.mock.calls[0][0] as VocabularyItem
    const reviewLog = onUpdateVocabulary.mock.calls[0][1] as { card_id: string; rating: number }
    expect(updated.word).toBe('resilient')
    expect(updated.reps).toBe(1)
    expect(updated.repetitions).toBe(1)
    expect(updated.state).toBe(1)
    expect(updated.stability).toBeGreaterThan(0)
    expect(updated.difficulty).toBeGreaterThanOrEqual(1)
    expect(updated.due).toBeTruthy()
    expect(reviewLog.card_id).toBe('v1')
    expect(reviewLog.rating).toBe(3)

    // Advances to second card
    expect(screen.getByText('curiosity')).toBeInTheDocument()
  })

  it('completes session after last card and presents completion summary screen', () => {
    const onUpdateVocabulary = vi.fn()
    const onClose = vi.fn()

    render(
      <FlashcardReviewModal
        isOpen={true}
        onClose={onClose}
        itemsToReview={[mockVocabList[0]]}
        onUpdateVocabulary={onUpdateVocabulary}
      />
    )

    // Flip card
    fireEvent.click(screen.getByRole('button', { name: /Flip Card/i }))

    // Rate Good
    fireEvent.click(screen.getByText(/3\. Good/i))

    // Completion screen shows celebration message
    expect(
      screen.getByText(/Session completed!/i)
    ).toBeInTheDocument()
    expect(screen.getByText(/Back to Vocabulary/i)).toBeInTheDocument()

    // Exit
    fireEvent.click(screen.getByText(/Back to Vocabulary/i))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('AddVocabularyModal Component', () => {
  it('allows entering custom word, meaning, example sentence and submits', () => {
    const onAddVocabulary = vi.fn()
    const onClose = vi.fn()

    render(
      <AddVocabularyModal
        isOpen={true}
        onClose={onClose}
        onAddVocabulary={onAddVocabulary}
      />
    )

    expect(screen.getByText('Add New Vocabulary Word')).toBeInTheDocument()

    const wordInput = screen.getByPlaceholderText(/e\.g\. determine, breakthrough/i)
    const posSelect = screen.getByLabelText(/Dạng từ/i)
    const meaningInput = screen.getByPlaceholderText(/e\.g\. xác định, đột phá/i)

    fireEvent.change(wordInput, { target: { value: 'innovation' } })
    fireEvent.change(posSelect, { target: { value: 'n' } })
    fireEvent.change(meaningInput, { target: { value: 'sự đổi mới sáng tạo' } })

    const submitBtn = screen.getByRole('button', { name: /Save Vocabulary/i })
    fireEvent.click(submitBtn)

    expect(onAddVocabulary).toHaveBeenCalledTimes(1)
    const submitted = onAddVocabulary.mock.calls[0][0] as VocabularyItem
    expect(submitted.word).toBe('innovation')
    expect(submitted.meaning).toBe('(n) sự đổi mới sáng tạo')
    expect(submitted.state).toBe(0)
    expect(submitted.reps).toBe(0)
    expect(submitted.lapses).toBe(0)
    expect(submitted.due).toBeTruthy()
    expect(onClose).toHaveBeenCalled()
  })
})
