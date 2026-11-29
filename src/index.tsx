import { render } from 'preact';
import './style/index.scss';
import App from './components/App';

const rootEl = document.querySelector('#app') || document.body;
render(<App />, rootEl);
