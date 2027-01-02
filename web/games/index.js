// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// To add a game: create a module next to this file and add it to the list.
import x01 from './x01.js';
import cricket from './cricket.js';
import clock from './clock.js';
import bobs27 from './bobs27.js';
import shanghai from './shanghai.js';
import bermuda from './bermuda.js';
import segment from './segment.js';
import d99 from './darts99.js';
import rcheckout from './rcheckout.js';
import countup from './countup.js';
import bullseye from './bullseye.js';
import c121 from './c121.js';
import killer from './killer.js';
import gotcha from './gotcha.js';
// World of Sports guide for future modules: name the player, role and next action in hints;
// make role/period handoffs explicit, with endTurnLabel when confirmation is needed.
// Keep full rules and option explanations in rules.html / locale __rules and available in-match.
import aussieRules from './aussieRules.js';
import football from './football.js';
import englishCricket from './englishCricket.js';
import golf from './golf.js';
import snooker from './snooker.js';
import curling from './curling.js';
import sumo from './sumo.js';
import petanque from './petanque.js';
import bowling from './bowling.js';
import baseball from './baseball.js';
import random from './random.js';
import lineweight from './lineweight.js';
import free from './free.js';
import zombies from './zombies.js';

export const GAMES = [x01, cricket, killer, gotcha, aussieRules, football, englishCricket, baseball, golf, snooker, bowling, curling, sumo, petanque, clock, bobs27, shanghai, bermuda, segment, d99, bullseye, rcheckout, c121, countup, random, lineweight, free, zombies];
export const LISTED_GAMES = GAMES.filter(g => g.kind !== 'arcade');
