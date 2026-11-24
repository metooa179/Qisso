import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ECONOMY,
  type ChapterSummary,
  type CommentView,
  type StoryDetail,
} from '@katha/shared';
import { Icon } from '../components/Icon';
import { Alert, Avatar, Button, CoinPill, Modal, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categoryLabel, compactNumber, coverGradient, languageLabel, relativeDate } from '../lib/format';

export function StoryPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [story, setStory] = useState<StoryDetail | null>(null);
  const [comments, setComments] = useState<CommentView[]>([]);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftCoins, setGiftCoins] = useState<number>(ECONOMY.giftOptions[0]);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const detail = await api.getStory(slug);
      setStory(detail);
      const page = await api.comments(detail.id);
      setComments(page.items);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Alert>{error}</Alert>;
  if (!story) return <Spinner />;

  const firstChapter = story.chapters[0];
  const firstUnlocked = story.chapters.find((chapter) => chapter.isUnlocked);

  const requireAuth = (): boolean => {
    if (user) return true;
    navigate('/login', { state: { next: `/story/${slug}` } });
    return false;
  };

  async function toggleLike() {
    if (!requireAuth()) return;
    setBusy(true);
    try {
      const result = await api.likeStory(story!.id);
      setStory({ ...story!, myReaction: result.liked ? 'LIKE' : null, likeCount: result.likeCount });
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleFollow() {
    if (!requireAuth()) return;
    setBusy(true);
    try {
      const result = await api.followAuthor(story!.author.id);
      setStory({ ...story!, isFollowingAuthor: result.following });
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function unlock(chapter: ChapterSummary) {
    if (!requireAuth()) return;
    setBusy(true);
    setNotice('');
    try {
      await api.unlockChapter(chapter.id);
      await load();
      navigate(`/read/${story!.id}/${chapter.index}`);
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function rate(stars: number) {
    if (!requireAuth()) return;
    try {
      const result = await api.rateStory(story!.id, stars);
      setStory({
        ...story!,
        myRating: result.myRating,
        ratingAverage: result.ratingAverage,
        ratingCount: result.ratingCount,
      });
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  async function sendGift() {
    if (!requireAuth()) return;
    setBusy(true);
    try {
      await api.gift(story!.id, giftCoins);
      setGiftOpen(false);
      setNotice(`लेखक को ${giftCoins} कॉइन की भेंट पहुँच गई। धन्यवाद!`);
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function postComment() {
    if (!requireAuth() || !comment.trim()) return;
    setBusy(true);
    try {
      const created = await api.addComment(story!.id, comment.trim());
      setComments((current) => [created, ...current]);
      setComment('');
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="card overflow-hidden">
        <div
          className="relative px-6 pb-8 pt-10 text-white sm:px-10"
          style={
            story.coverUrl
              ? { backgroundImage: `url(${story.coverUrl})`, backgroundSize: 'cover' }
              : { background: coverGradient(story.id) }
          }
        >
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
          <div className="relative">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="rounded-full bg-white/20 px-2.5 py-1 backdrop-blur">
                {languageLabel(story.language)}
              </span>
              <span className="rounded-full bg-white/20 px-2.5 py-1 backdrop-blur">
                {categoryLabel(story.category)}
              </span>
              {story.ratingAverage !== null && (
                <span className="rounded-full bg-white/20 px-2.5 py-1 backdrop-blur">
                  ★ {story.ratingAverage} · {story.ratingCount}
                </span>
              )}
            </div>
            <h1 className="mt-4 max-w-2xl font-display text-3xl leading-tight sm:text-4xl">
              {story.title}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/80">
              {story.description}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {firstChapter && (
                <Link
                  to={`/read/${story.id}/${(firstUnlocked ?? firstChapter).index}`}
                  className="btn bg-white text-ink-900 hover:bg-ink-100"
                >
                  {story.chapters.some((c) => c.isUnlocked) ? 'पढ़ना जारी रखें' : 'पहला अध्याय पढ़ें'}
                </Link>
              )}
              <button
                className="btn border border-white/30 bg-white/10 text-white hover:bg-white/20"
                onClick={toggleLike}
                disabled={busy}
              >
                <Icon name="heart" size={14} filled={story.myReaction === 'LIKE'} />
                {story.myReaction === 'LIKE' ? 'पसंद है' : 'पसंद करें'} ·{' '}
                {compactNumber(story.likeCount)}
              </button>
              <button
                className="btn border border-white/30 bg-white/10 text-white hover:bg-white/20"
                onClick={toggleFollow}
                disabled={busy}
              >
                {story.isFollowingAuthor ? 'फ़ॉलो कर रहे हैं' : 'लेखक को फ़ॉलो करें'}
              </button>
              {user?.id !== story.author.id && (
                <button
                  className="btn border border-white/30 bg-white/10 text-white hover:bg-white/20"
                  onClick={() => (requireAuth() ? setGiftOpen(true) : undefined)}
                >
                  भेंट दें
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 px-6 py-4 text-sm text-ink-500 sm:px-10">
          <div className="flex items-center gap-2">
            <Avatar name={story.author.displayName} size={32} />
            <span>
              <span className="block font-medium text-ink-800">{story.author.displayName}</span>
              <span className="text-xs text-ink-400">लेखक · {relativeDate(story.publishedAt)}</span>
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span>{story.chapterCount} अध्याय</span>
            <span>{story.freeChapterCount} मुफ़्त</span>
            <span className="inline-flex items-center gap-1">
              <Icon name="eye" size={13} /> {compactNumber(story.readCount)}
            </span>
          </div>
        </div>
      </section>

      {notice && <Alert tone="info">{notice}</Alert>}

      <section className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-semibold text-ink-900">अध्याय</h2>
            <span className="text-xs text-ink-400">मुफ़्त से शुरू करें</span>
          </div>
          <ol className="card divide-y divide-ink-100 overflow-hidden">
            {story.chapters.map((chapter) => (
              <li key={chapter.id} className="flex items-center gap-3 px-4 py-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-ink-100 font-display text-sm text-ink-600">
                  {chapter.index}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{chapter.title}</p>
                  <p className="text-xs text-ink-400">
                    {chapter.wordCount} शब्द · {chapter.isUnlocked ? 'खुला है' : 'लॉक'}
                  </p>
                </div>
                {chapter.isUnlocked ? (
                  <Link to={`/read/${story.id}/${chapter.index}`} className="btn-ghost text-xs">
                    पढ़ें
                  </Link>
                ) : (
                  <button
                    className="btn-accent text-xs"
                    onClick={() => unlock(chapter)}
                    disabled={busy}
                  >
                    {chapter.coinPrice} कॉइन में अनलॉक
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-4">
          <div className="card space-y-3 p-5">
            <h3 className="font-display text-base font-semibold text-ink-900">कहानी को रेटिंग दें</h3>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((stars) => (
                <button
                  key={stars}
                  onClick={() => rate(stars)}
                  className={`text-2xl transition hover:scale-110 ${
                    (story.myRating ?? 0) >= stars ? 'text-saffron-500' : 'text-ink-200'
                  }`}
                  aria-label={`${stars} स्टार`}
                >
                  ★
                </button>
              ))}
            </div>
            <p className="text-xs text-ink-400">
              {story.myRating ? `आपने ${story.myRating} स्टार दिए` : 'आपकी रेटिंग लेखक को दिखती है'}
            </p>
          </div>

          <div className="card space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-ink-900">
                टिप्पणियाँ · {comments.length}
              </h3>
            </div>
            <div className="flex gap-2">
              <input
                className="field"
                placeholder="अपनी बात लिखें…"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && postComment()}
              />
              <Button onClick={postComment} disabled={busy || !comment.trim()}>
                भेजें
              </Button>
            </div>
            <ul className="max-h-80 space-y-3 overflow-y-auto pt-1">
              {comments.length === 0 && (
                <li className="text-xs text-ink-400">पहली टिप्पणी आपकी हो सकती है।</li>
              )}
              {comments.map((item) => (
                <li key={item.id} className="flex gap-2.5">
                  <Avatar name={item.author.displayName} size={28} />
                  <div>
                    <p className="text-xs font-medium text-ink-800">{item.author.displayName}</p>
                    <p className="text-sm leading-relaxed text-ink-600">{item.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <Modal open={giftOpen} title="लेखक को भेंट दें" onClose={() => setGiftOpen(false)}>
        <p className="text-sm text-ink-500">
          भेंट का {ECONOMY.authorShareBps / 100}% सीधे लेखक को मिलता है।
        </p>
        <div className="mt-4 flex gap-2">
          {ECONOMY.giftOptions.map((option) => (
            <button
              key={option}
              onClick={() => setGiftCoins(option)}
              className={`flex-1 rounded-xl border px-3 py-3 text-sm font-semibold transition ${
                giftCoins === option
                  ? 'border-saffron-400 bg-saffron-50 text-saffron-800'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
            >
              <CoinPill coins={option} />
            </button>
          ))}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setGiftOpen(false)}>
            रद्द करें
          </button>
          <Button variant="accent" onClick={sendGift} disabled={busy}>
            {giftCoins} कॉइन भेंट करें
          </Button>
        </div>
      </Modal>
    </div>
  );
}
